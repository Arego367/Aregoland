// 3510fm — the forwarder between two real LiveKit servers (the release binary
// the node runs, LK_SERVER_BIN). Measured:
//  1. an author on server A publishes a sealed track (its payload sealed with
//     the author's key, AES-GCM — the forwarder never has that key); a reader
//     on server B gets the identical payload bytes and opens them with the
//     author's key;
//  2. on B the track is the author's (its identity) and flagged encrypted;
//  3. a forwarder the other way (B → A) does not carry the copy back: on A
//     the author stays the one participant of that identity, no loop.
//
// Run: LK_SERVER_BIN=/path/livekit-server go test ./... (daemon/forwarder.smoke.mjs).
package main

import (
	"bytes"
	"context"
	"crypto/aes"
	"crypto/cipher"
	"crypto/rand"
	"fmt"
	"net"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"testing"
	"time"

	"github.com/livekit/protocol/auth"
	"github.com/livekit/protocol/livekit"
	lksdk "github.com/livekit/server-sdk-go/v2"
	"github.com/pion/rtp"
	"github.com/pion/webrtc/v4"
)

type server struct {
	url, key, secret string
	cmd              *exec.Cmd
}

func startServer(t *testing.T, bin string, port, rtcTCP, udpStart int, key string) *server {
	t.Helper()
	secret := fmt.Sprintf("%s-secret-0123456789abcdefghijklmnopqrstuvwxyz", key)
	dir := t.TempDir()
	conf := fmt.Sprintf("port: %d\nrtc:\n  tcp_port: %d\n  port_range_start: %d\n  port_range_end: %d\n  use_external_ip: false\n  node_ip: 127.0.0.1\nkeys:\n  %s: %s\nlogging:\n  level: error\n",
		port, rtcTCP, udpStart, udpStart+200, key, secret)
	path := filepath.Join(dir, "livekit.yaml")
	if err := os.WriteFile(path, []byte(conf), 0o600); err != nil {
		t.Fatal(err)
	}
	cmd := exec.Command(bin, "--config", path)
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = cmd.Process.Kill(); _, _ = cmd.Process.Wait() })
	deadline := time.Now().Add(15 * time.Second)
	for time.Now().Before(deadline) {
		if c, err := net.Dial("tcp", fmt.Sprintf("127.0.0.1:%d", port)); err == nil {
			_ = c.Close()
			return &server{url: fmt.Sprintf("ws://127.0.0.1:%d", port), key: key, secret: secret, cmd: cmd}
		}
		time.Sleep(100 * time.Millisecond)
	}
	t.Fatalf("livekit on %d did not start", port)
	return nil
}

func hiddenToken(t *testing.T, s *server, room, identity string) string {
	t.Helper()
	no, yes := false, true
	tok, err := auth.NewAccessToken(s.key, s.secret).SetIdentity(identity).SetVideoGrant(&auth.VideoGrant{
		RoomJoin: true, Room: room, Hidden: true, CanSubscribe: &yes, CanPublish: &no, CanPublishData: &no,
	}).ToJWT()
	if err != nil {
		t.Fatal(err)
	}
	return tok
}

func seal(t *testing.T, aead cipher.AEAD, plain []byte) []byte {
	iv := make([]byte, aead.NonceSize())
	if _, err := rand.Read(iv); err != nil {
		t.Fatal(err)
	}
	return append(iv, aead.Seal(nil, iv, plain, nil)...)
}

func open(aead cipher.AEAD, sealed []byte) ([]byte, error) {
	n := aead.NonceSize()
	if len(sealed) < n {
		return nil, fmt.Errorf("short")
	}
	return aead.Open(nil, sealed[:n], sealed[n:], nil)
}

func TestForwardSealedTrack(t *testing.T) {
	bin := os.Getenv("LK_SERVER_BIN")
	if bin == "" {
		t.Skip("LK_SERVER_BIN not set — no LiveKit server to run against")
	}
	const room = "space-call:space-3510fm"
	a := startServer(t, bin, 17880, 17881, 52000, "keya")
	b := startServer(t, bin, 18880, 18881, 53000, "keyb")

	// The author's key — only author and reader hold it.
	key := make([]byte, 32)
	_, _ = rand.Read(key)
	block, _ := aes.NewCipher(key)
	aead, _ := cipher.NewGCM(block)

	// Forwarder A → B (run by B's node with the token A's node minted for it).
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	fwd := New(Config{RemoteURL: a.url, RemoteToken: hiddenToken(t, a, room, "fwd-node-BBBBBBBBBB"), LocalURL: b.url, APIKey: b.key, APISecret: b.secret, Room: room})
	go func() { _ = fwd.Run(ctx) }()
	// … and B → A, to prove no copy comes back.
	back := New(Config{RemoteURL: b.url, RemoteToken: hiddenToken(t, b, room, "fwd-node-AAAAAAAAAA"), LocalURL: a.url, APIKey: a.key, APISecret: a.secret, Room: room})
	go func() { _ = back.Run(ctx) }()

	// The reader on B.
	var mu sync.Mutex
	var gotEnc livekit.Encryption_Type
	var gotIdentity, gotMeta string
	opened := map[string]bool{}
	raw := [][]byte{}
	readerCB := lksdk.NewRoomCallback()
	readerCB.OnTrackSubscribed = func(track *webrtc.TrackRemote, pub *lksdk.RemoteTrackPublication, rp *lksdk.RemoteParticipant) {
		mu.Lock()
		gotIdentity, gotMeta, gotEnc = rp.Identity(), rp.Metadata(), pub.TrackInfo().GetEncryption()
		mu.Unlock()
		go func() {
			for {
				pkt, _, err := track.ReadRTP()
				if err != nil {
					return
				}
				plain, err := open(aead, pkt.Payload)
				mu.Lock()
				raw = append(raw, append([]byte(nil), pkt.Payload...))
				if err == nil {
					opened[string(plain)] = true
				}
				mu.Unlock()
			}
		}()
	}
	reader, err := lksdk.ConnectToRoom(b.url, lksdk.ConnectInfo{APIKey: b.key, APISecret: b.secret, RoomName: room, ParticipantIdentity: "AC-READER"}, readerCB)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Disconnect()

	// The author on A publishes a sealed audio track.
	author, err := lksdk.ConnectToRoom(a.url, lksdk.ConnectInfo{APIKey: a.key, APISecret: a.secret, RoomName: room, ParticipantIdentity: "AC-AUTHOR"}, lksdk.NewRoomCallback())
	if err != nil {
		t.Fatal(err)
	}
	defer author.Disconnect()
	track, err := lksdk.NewLocalTrack(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeOpus, ClockRate: 48000, Channels: 2})
	if err != nil {
		t.Fatal(err)
	}
	if _, err := author.LocalParticipant.PublishTrack(track, &lksdk.TrackPublicationOptions{Name: "mic", Source: livekit.TrackSource_MICROPHONE, Encryption: livekit.Encryption_GCM}); err != nil {
		t.Fatal(err)
	}
	sent := map[string][]byte{}
	deadline := time.Now().Add(25 * time.Second)
	for i := 0; time.Now().Before(deadline); i++ {
		plain := []byte(fmt.Sprintf("frame-%d", i))
		sealed := seal(t, aead, plain)
		sent[string(plain)] = sealed
		_ = track.WriteRTP(&rtp.Packet{Header: rtp.Header{Version: 2, PayloadType: 111, SequenceNumber: uint16(i), Timestamp: uint32(i * 960), Marker: true}, Payload: sealed}, nil)
		time.Sleep(20 * time.Millisecond)
		mu.Lock()
		n := len(opened)
		mu.Unlock()
		if n >= 50 {
			break
		}
	}

	mu.Lock()
	defer mu.Unlock()
	if len(opened) < 50 {
		t.Fatalf("1. the reader on B opened %d sealed frames (want ≥ 50)", len(opened))
	}
	identical := 0
	for _, p := range raw {
		pl, err := open(aead, p)
		if err == nil && bytes.Equal(sent[string(pl)], p) {
			identical++
		}
	}
	if identical < 50 {
		t.Fatalf("1. payload bytes on B identical to what the author sealed: %d (want ≥ 50)", identical)
	}
	if gotIdentity != "AC-AUTHOR" || gotMeta != CopyMarker || gotEnc != livekit.Encryption_GCM {
		t.Fatalf("2. on B the track should be the author's, marked, encrypted: identity=%q meta=%q enc=%v", gotIdentity, gotMeta, gotEnc)
	}
	// 3. no loop: on A the author is the one participant of its identity, the copy from B was not carried back.
	back.mu.Lock()
	_, carriedBack := back.copies["AC-AUTHOR"]
	back.mu.Unlock()
	if carriedBack {
		t.Fatal("3. the B → A forwarder carried the author's copy back to A")
	}
	t.Logf("opened %d sealed frames on B, %d byte-identical; identity %s, %v", len(opened), identical, gotIdentity, gotEnc)
}
