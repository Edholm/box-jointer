// Command box-jointer serves a web app for planning box joints on the
// Woodpeckers Adjusta-Joint.
//
// Usage:
//
//	box-jointer [-addr :8080] [-dev]        serve the app
//	box-jointer [-addr :8080] healthcheck   check a running server's /health
package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"log"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/Edholm/box-jointer/internal/server"
	"github.com/Edholm/box-jointer/web"
)

// version is set at build time (see .ko.yaml).
var version = "dev"

func main() {
	addr := flag.String("addr", ":8080", "address to listen on")
	dev := flag.Bool("dev", false, "serve UI files from web/static on disk instead of the embedded copy")
	flag.Parse()

	if flag.Arg(0) == "healthcheck" {
		if err := healthcheck(*addr); err != nil {
			fmt.Fprintln(os.Stderr, err)
			os.Exit(1)
		}
		return
	}

	static := web.Static()
	if *dev {
		static = os.DirFS("web/static")
	}

	srv := &http.Server{
		Addr:              *addr,
		Handler:           server.New(static, version),
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		log.Printf("box-jointer %s listening on %s", version, *addr)
		if err := srv.ListenAndServe(); err != nil && !errors.Is(err, http.ErrServerClosed) {
			log.Fatal(err)
		}
	}()

	<-ctx.Done()
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil {
		log.Printf("shutdown: %v", err)
	}
}

// healthcheck requests /health on the server at addr. The image has no shell
// or curl, so container health checks run this instead.
func healthcheck(addr string) error {
	_, port, err := net.SplitHostPort(addr)
	if err != nil {
		return fmt.Errorf("bad -addr %q: %w", addr, err)
	}
	client := &http.Client{Timeout: 3 * time.Second}
	resp, err := client.Get("http://" + net.JoinHostPort("127.0.0.1", port) + "/health")
	if err != nil {
		return err
	}
	defer resp.Body.Close()
	if resp.StatusCode != http.StatusOK {
		return fmt.Errorf("health: %s", resp.Status)
	}
	return nil
}
