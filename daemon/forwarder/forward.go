// 3510fm — THE FORWARDER BETWEEN TWO OF A HOUSE'S SERVERS (card 6.73; 3510fa
// piece 1; Aras 3510fh: our own forwarder, the video never opened; 3510fr:
// LiveKit's Go library and Pion inside the node).
//
// A call bigger than one server runs on two (signaling-server/server.js
// `assignCallSfuNode`, daemon/call-net.js). This program, run by this server's
// node for one linked server, carries the other server's participants into
// this server's room:
//
//   - it joins the OTHER server's room hidden and subscribe-only (the token the
//     other node minted for it, `fwd-<this node>`);
//   - for each author there it joins THIS server's room under that author's own
//     identity (the token minted here) and publishes each of the author's
//     tracks as raw RTP with the same encryption flag, packet for packet: the
//     payload is sealed by the author's device (LiveKit end-to-end encryption)
//     and passes through unopened — this program holds no key and decodes
//     nothing. Receiving apps open it with the author's key as always, because
//     the participant carries the author's identity;
//   - keyframe requests from this side (PLI/FIR) go back to the author;
//   - copies it makes are marked (participant metadata `aregoland-fwd`), and it
//     never carries a marked participant back — no loop between two servers.
//
// It ends when the other server's room closes or its line drops.
package main

import (
	"context"
	"log"
	"strings"
	"sync"

	lksdk "github.com/livekit/server-sdk-go/v2"
	"github.com/pion/rtcp"
	"github.com/pion/webrtc/v4"
)

// CopyMarker marks the participants a forwarder made.
const CopyMarker = "aregoland-fwd"

// Config names both servers. Secrets come from the node's own settings.
type Config struct {
	RemoteURL   string // the other server's public LiveKit address
	RemoteToken string // hidden, subscribe-only, minted by the other node
	LocalURL    string // this server's LiveKit (the daemon's api URL)
	APIKey      string // this server's key/secret, to mint the authors' copies
	APISecret   string
	Room        string // space-call:<house>
}

type copyOf struct {
	room   *lksdk.Room
	tracks map[string]*lksdk.LocalTrackPublication // remote track sid → our publication
}

// Forwarder carries one other server's authors into this server's room.
type Forwarder struct {
	cfg    Config
	mu     sync.Mutex
	copies map[string]*copyOf // author identity → its copy here
	remote *lksdk.Room
	done   chan struct{}
	once   sync.Once
}

// IsCopy: a participant some forwarder made (or a forwarder itself) — never carried on.
func IsCopy(identity, metadata string) bool {
	return metadata == CopyMarker || strings.HasPrefix(identity, "fwd-")
}

func New(cfg Config) *Forwarder {
	return &Forwarder{cfg: cfg, copies: map[string]*copyOf{}, done: make(chan struct{})}
}

// Run joins the other server's room and forwards until it closes or ctx ends.
func (f *Forwarder) Run(ctx context.Context) error {
	cb := lksdk.NewRoomCallback()
	cb.OnTrackSubscribed = f.onTrack
	cb.OnTrackUnsubscribed = f.onTrackGone
	cb.OnParticipantDisconnected = func(rp *lksdk.RemoteParticipant) { f.dropCopy(rp.Identity()) }
	cb.OnDisconnected = func() { f.stop() }
	room, err := lksdk.ConnectToRoomWithToken(f.cfg.RemoteURL, f.cfg.RemoteToken, cb)
	if err != nil {
		return err
	}
	f.remote = room
	select {
	case <-ctx.Done():
	case <-f.done:
	}
	f.stop()
	return nil
}

func (f *Forwarder) stop() {
	f.once.Do(func() {
		if f.remote != nil {
			f.remote.Disconnect()
		}
		f.mu.Lock()
		for id, c := range f.copies {
			c.room.Disconnect()
			delete(f.copies, id)
		}
		f.mu.Unlock()
		close(f.done)
	})
}

func (f *Forwarder) ensureCopy(identity string) (*copyOf, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	if c, ok := f.copies[identity]; ok {
		return c, nil
	}
	room, err := lksdk.ConnectToRoom(f.cfg.LocalURL, lksdk.ConnectInfo{
		APIKey: f.cfg.APIKey, APISecret: f.cfg.APISecret, RoomName: f.cfg.Room,
		ParticipantIdentity: identity, ParticipantMetadata: CopyMarker,
	}, lksdk.NewRoomCallback(), lksdk.WithAutoSubscribe(false))
	if err != nil {
		return nil, err
	}
	c := &copyOf{room: room, tracks: map[string]*lksdk.LocalTrackPublication{}}
	f.copies[identity] = c
	return c, nil
}

func (f *Forwarder) onTrack(track *webrtc.TrackRemote, pub *lksdk.RemoteTrackPublication, rp *lksdk.RemoteParticipant) {
	if IsCopy(rp.Identity(), rp.Metadata()) {
		return
	}
	c, err := f.ensureCopy(rp.Identity())
	if err != nil {
		log.Printf("[forward] copy for %.8s… not made: %v", rp.Identity(), err)
		return
	}
	ssrc := track.SSRC()
	local, err := lksdk.NewLocalTrack(track.Codec().RTPCodecCapability, lksdk.WithRTCPHandler(func(p rtcp.Packet) {
		switch p.(type) {
		case *rtcp.PictureLossIndication, *rtcp.FullIntraRequest:
			rp.WritePLI(ssrc)
		}
	}))
	if err != nil {
		log.Printf("[forward] track not made: %v", err)
		return
	}
	info := pub.TrackInfo()
	lpub, err := c.room.LocalParticipant.PublishTrack(local, &lksdk.TrackPublicationOptions{
		Name: pub.Name(), Source: pub.Source(), Encryption: info.GetEncryption(),
		VideoWidth: int(info.GetWidth()), VideoHeight: int(info.GetHeight()),
	})
	if err != nil {
		log.Printf("[forward] track not published: %v", err)
		return
	}
	f.mu.Lock()
	c.tracks[pub.SID()] = lpub
	f.mu.Unlock()
	rp.WritePLI(ssrc) // a keyframe for whoever watches here first
	go func() {
		for {
			pkt, _, err := track.ReadRTP()
			if err != nil {
				return
			}
			// The sealed payload goes on as it came — never opened, never changed.
			if err := local.WriteRTP(pkt, nil); err != nil {
				return
			}
		}
	}()
}

func (f *Forwarder) onTrackGone(_ *webrtc.TrackRemote, pub *lksdk.RemoteTrackPublication, rp *lksdk.RemoteParticipant) {
	f.mu.Lock()
	c := f.copies[rp.Identity()]
	var lpub *lksdk.LocalTrackPublication
	if c != nil {
		lpub = c.tracks[pub.SID()]
		delete(c.tracks, pub.SID())
	}
	f.mu.Unlock()
	if c != nil && lpub != nil {
		_ = c.room.LocalParticipant.UnpublishTrack(lpub.SID())
	}
}

func (f *Forwarder) dropCopy(identity string) {
	f.mu.Lock()
	c := f.copies[identity]
	delete(f.copies, identity)
	f.mu.Unlock()
	if c != nil {
		c.room.Disconnect()
	}
}
