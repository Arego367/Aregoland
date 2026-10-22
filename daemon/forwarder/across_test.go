// 3510fn — a call across two servers, as its people see it. Between two real
// LiveKit servers (LK_SERVER_BIN), a forwarder A → B, an author on A, a
// reader on B. Measured:
//  1. the author mutes its track on A → on B the author's track is muted;
//     unmutes → unmuted;
//  2. a second author leaves A → it leaves B;
//  3. B removes the author's copy (a kick reaches every server of the call)
//     → the forwarder does not make it again, also when the author publishes
//     another track;
//  4. B's LiveKit goes → the forwarder ends (the node starts it anew,
//     call-net.js).
package main

import (
	"context"
	"os"
	"sync"
	"testing"
	"time"

	"github.com/livekit/protocol/livekit"
	lksdk "github.com/livekit/server-sdk-go/v2"
	"github.com/pion/rtp"
	"github.com/pion/webrtc/v4"
)

func publishOpus(t *testing.T, room *lksdk.Room, name string) (*lksdk.LocalTrack, *lksdk.LocalTrackPublication, func()) {
	t.Helper()
	track, err := lksdk.NewLocalTrack(webrtc.RTPCodecCapability{MimeType: webrtc.MimeTypeOpus, ClockRate: 48000, Channels: 2})
	if err != nil {
		t.Fatal(err)
	}
	pub, err := room.LocalParticipant.PublishTrack(track, &lksdk.TrackPublicationOptions{Name: name, Source: livekit.TrackSource_MICROPHONE, Encryption: livekit.Encryption_GCM})
	if err != nil {
		t.Fatal(err)
	}
	stop := make(chan struct{})
	go func() {
		for i := 0; ; i++ {
			select {
			case <-stop:
				return
			case <-time.After(20 * time.Millisecond):
			}
			_ = track.WriteRTP(&rtp.Packet{Header: rtp.Header{Version: 2, PayloadType: 111, SequenceNumber: uint16(i), Timestamp: uint32(i * 960)}, Payload: []byte{1, 2, 3, byte(i)}}, nil)
		}
	}()
	return track, pub, func() { close(stop) }
}

func TestAcrossServers(t *testing.T) {
	bin := os.Getenv("LK_SERVER_BIN")
	if bin == "" {
		t.Skip("LK_SERVER_BIN not set — no LiveKit server to run against")
	}
	const room = "space-call:space-3510fn"
	a := startServer(t, bin, 17890, 17891, 54000, "keya")
	b := startServer(t, bin, 18890, 18891, 55000, "keyb")
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	fwd := New(Config{RemoteURL: a.url, RemoteToken: hiddenToken(t, a, room, "fwd-node-BBBBBBBBBB"), LocalURL: b.url, APIKey: b.key, APISecret: b.secret, Room: room})
	ended := make(chan struct{})
	go func() { _ = fwd.Run(ctx); close(ended) }()

	var mu sync.Mutex
	subscribed := map[string]int{}
	muted := map[string]bool{}
	gone := map[string]bool{}
	cb := lksdk.NewRoomCallback()
	cb.OnTrackSubscribed = func(_ *webrtc.TrackRemote, _ *lksdk.RemoteTrackPublication, rp *lksdk.RemoteParticipant) {
		mu.Lock()
		subscribed[rp.Identity()]++
		mu.Unlock()
	}
	cb.OnTrackMuted = func(_ lksdk.TrackPublication, p lksdk.Participant) { mu.Lock(); muted[p.Identity()] = true; mu.Unlock() }
	cb.OnTrackUnmuted = func(_ lksdk.TrackPublication, p lksdk.Participant) { mu.Lock(); muted[p.Identity()] = false; mu.Unlock() }
	cb.OnParticipantDisconnected = func(rp *lksdk.RemoteParticipant) { mu.Lock(); gone[rp.Identity()] = true; mu.Unlock() }
	reader, err := lksdk.ConnectToRoom(b.url, lksdk.ConnectInfo{APIKey: b.key, APISecret: b.secret, RoomName: room, ParticipantIdentity: "AC-READER"}, cb)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Disconnect()
	until := func(what string, cond func() bool) {
		t.Helper()
		for end := time.Now().Add(15 * time.Second); time.Now().Before(end); time.Sleep(50 * time.Millisecond) {
			mu.Lock()
			ok := cond()
			mu.Unlock()
			if ok {
				return
			}
		}
		t.Fatalf("%s: not seen within 15 s", what)
	}

	author, err := lksdk.ConnectToRoom(a.url, lksdk.ConnectInfo{APIKey: a.key, APISecret: a.secret, RoomName: room, ParticipantIdentity: "AC-AUTHOR"}, lksdk.NewRoomCallback())
	if err != nil {
		t.Fatal(err)
	}
	defer author.Disconnect()
	_, mic, stopMic := publishOpus(t, author, "mic")
	defer stopMic()
	until("the author's track on B", func() bool { return subscribed["AC-AUTHOR"] == 1 })

	// 1. mute and unmute mirrored.
	mic.SetMuted(true)
	until("1. the author's track muted on B", func() bool { return muted["AC-AUTHOR"] })
	mic.SetMuted(false)
	until("1. the author's track unmuted on B", func() bool { v, ok := muted["AC-AUTHOR"]; return ok && !v })

	// 2. a second author leaves A → it leaves B.
	leaver, err := lksdk.ConnectToRoom(a.url, lksdk.ConnectInfo{APIKey: a.key, APISecret: a.secret, RoomName: room, ParticipantIdentity: "AC-LEAVER"}, lksdk.NewRoomCallback())
	if err != nil {
		t.Fatal(err)
	}
	_, _, stopLeaver := publishOpus(t, leaver, "mic")
	until("2. the second author on B", func() bool { return subscribed["AC-LEAVER"] == 1 })
	stopLeaver()
	leaver.Disconnect()
	until("2. the second author gone from B", func() bool { return gone["AC-LEAVER"] })

	// 3. B removes the author's copy: not made again.
	rs := lksdk.NewRoomServiceClient(b.url, b.key, b.secret)
	if _, err := rs.RemoveParticipant(context.Background(), &livekit.RoomParticipantIdentity{Room: room, Identity: "AC-AUTHOR"}); err != nil {
		t.Fatal(err)
	}
	until("3. the author's copy gone from B", func() bool { return gone["AC-AUTHOR"] })
	_, _, stopCam := publishOpus(t, author, "second")
	defer stopCam()
	time.Sleep(3 * time.Second)
	mu.Lock()
	again := subscribed["AC-AUTHOR"]
	mu.Unlock()
	if again != 1 {
		t.Fatalf("3. the removed copy came back on B (%d subscriptions)", again)
	}

	// 4. B's LiveKit goes: the forwarder ends.
	leaver2, err := lksdk.ConnectToRoom(a.url, lksdk.ConnectInfo{APIKey: a.key, APISecret: a.secret, RoomName: room, ParticipantIdentity: "AC-THIRD"}, lksdk.NewRoomCallback())
	if err != nil {
		t.Fatal(err)
	}
	defer leaver2.Disconnect()
	_, _, stopThird := publishOpus(t, leaver2, "mic")
	defer stopThird()
	until("4. a third author on B", func() bool { return subscribed["AC-THIRD"] == 1 })
	_ = b.cmd.Process.Kill()
	killed := time.Now()
	select {
	case <-ended:
		t.Logf("ended %.1f s after B went", time.Since(killed).Seconds())
	case <-time.After(90 * time.Second):
		t.Fatal("4. B's LiveKit went, the forwarder still runs after 90 s")
	}
}
