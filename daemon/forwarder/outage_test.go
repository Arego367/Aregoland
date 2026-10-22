// 3510fo — the node ends the forwarder (a linked server left the call:
// `node_call_unlink` → call-net.js → SIGTERM). The real program, built here,
// between two real LiveKit servers (LK_SERVER_BIN). Measured:
//  1. while it runs, the other server's author is in this server's room;
//  2. on SIGTERM the program ends at once and the author's copy leaves this
//     server's room at once (it says goodbye, no waiting for a timeout) — the
//     call goes on here without it.
package main

import (
	"context"
	"os"
	"os/exec"
	"path/filepath"
	"sync"
	"syscall"
	"testing"
	"time"

	lksdk "github.com/livekit/server-sdk-go/v2"
	"github.com/pion/webrtc/v4"
)

func TestEndsOnSignal(t *testing.T) {
	bin := os.Getenv("LK_SERVER_BIN")
	if bin == "" {
		t.Skip("LK_SERVER_BIN not set — no LiveKit server to run against")
	}
	prog := filepath.Join(t.TempDir(), "lk-forward")
	if out, err := exec.Command("go", "build", "-o", prog, ".").CombinedOutput(); err != nil {
		t.Fatalf("build: %v\n%s", err, out)
	}
	const room = "space-call:space-3510fo"
	a := startServer(t, bin, 17900, 17901, 56000, "keya")
	b := startServer(t, bin, 18900, 18901, 57000, "keyb")

	var mu sync.Mutex
	seen, gone := false, time.Time{}
	cb := lksdk.NewRoomCallback()
	cb.OnTrackSubscribed = func(_ *webrtc.TrackRemote, _ *lksdk.RemoteTrackPublication, rp *lksdk.RemoteParticipant) {
		if rp.Identity() == "AC-AUTHOR" {
			mu.Lock()
			seen = true
			mu.Unlock()
		}
	}
	cb.OnParticipantDisconnected = func(rp *lksdk.RemoteParticipant) {
		if rp.Identity() == "AC-AUTHOR" {
			mu.Lock()
			gone = time.Now()
			mu.Unlock()
		}
	}
	reader, err := lksdk.ConnectToRoom(b.url, lksdk.ConnectInfo{APIKey: b.key, APISecret: b.secret, RoomName: room, ParticipantIdentity: "AC-READER"}, cb)
	if err != nil {
		t.Fatal(err)
	}
	defer reader.Disconnect()
	author, err := lksdk.ConnectToRoom(a.url, lksdk.ConnectInfo{APIKey: a.key, APISecret: a.secret, RoomName: room, ParticipantIdentity: "AC-AUTHOR"}, lksdk.NewRoomCallback())
	if err != nil {
		t.Fatal(err)
	}
	defer author.Disconnect()
	_, _, stopMic := publishOpus(t, author, "mic")
	defer stopMic()

	cmd := exec.Command(prog)
	cmd.Env = []string{
		"LKF_REMOTE_URL=" + a.url, "LKF_REMOTE_TOKEN=" + hiddenToken(t, a, room, "fwd-node-BBBBBBBBBB"),
		"LKF_LOCAL_URL=" + b.url, "LKF_API_KEY=" + b.key, "LKF_API_SECRET=" + b.secret, "LKF_ROOM=" + room,
	}
	if err := cmd.Start(); err != nil {
		t.Fatal(err)
	}
	exited := make(chan struct{})
	go func() { _ = cmd.Wait(); close(exited) }()
	defer func() { _ = cmd.Process.Kill() }()

	for end := time.Now().Add(15 * time.Second); time.Now().Before(end); time.Sleep(50 * time.Millisecond) {
		mu.Lock()
		ok := seen
		mu.Unlock()
		if ok {
			break
		}
	}
	mu.Lock()
	if !seen {
		mu.Unlock()
		t.Fatal("1. the other server's author did not come into this server's room")
	}
	mu.Unlock()

	_ = cmd.Process.Signal(syscall.SIGTERM)
	sent := time.Now()
	select {
	case <-exited:
	case <-time.After(5 * time.Second):
		t.Fatal("2. the program still runs 5 s after SIGTERM")
	}
	ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	for ctx.Err() == nil {
		mu.Lock()
		g := gone
		mu.Unlock()
		if !g.IsZero() {
			t.Logf("copy left %.2f s after SIGTERM", g.Sub(sent).Seconds())
			return
		}
		time.Sleep(50 * time.Millisecond)
	}
	t.Fatal("2. the author's copy still in this server's room 5 s after SIGTERM")
}
