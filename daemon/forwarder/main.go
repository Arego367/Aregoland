// lk-forward — started by the node (daemon/call-net.js) for one linked server
// of a house call; see forward.go. Its settings come in the environment, never
// on the command line (a token or secret on a command line is visible to every
// process of the machine): LKF_REMOTE_URL, LKF_REMOTE_TOKEN, LKF_LOCAL_URL,
// LKF_API_KEY, LKF_API_SECRET, LKF_ROOM. It writes no address of anyone
// anywhere (3510w F); its log names only short ids.
package main

import (
	"context"
	"log"
	"os"
	"os/signal"
	"syscall"

	protoLogger "github.com/livekit/protocol/logger"
	lksdk "github.com/livekit/server-sdk-go/v2"
)

func main() {
	cfg := Config{
		RemoteURL: os.Getenv("LKF_REMOTE_URL"), RemoteToken: os.Getenv("LKF_REMOTE_TOKEN"),
		LocalURL: os.Getenv("LKF_LOCAL_URL"), APIKey: os.Getenv("LKF_API_KEY"), APISecret: os.Getenv("LKF_API_SECRET"),
		Room: os.Getenv("LKF_ROOM"),
	}
	if cfg.RemoteURL == "" || cfg.RemoteToken == "" || cfg.LocalURL == "" || cfg.APIKey == "" || cfg.APISecret == "" || cfg.Room == "" {
		log.Fatal("[forward] settings missing")
	}
	// The library's own log names connection candidates (addresses) — off.
	lksdk.SetLogger(protoLogger.GetDiscardLogger())
	ctx, cancel := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer cancel()
	if err := New(cfg).Run(ctx); err != nil {
		log.Fatalf("[forward] other server not reached: %v", err)
	}
}
