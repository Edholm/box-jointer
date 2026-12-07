// Command box-jointer serves a web app for planning box joints on the
// Woodpeckers Adjusta-Joint.
//
// Usage:
//
//	box-jointer [-addr :8080] [-dev]        serve the app
//	box-jointer [-addr :8080] healthcheck   check a running server's /health
package main

import (
	"cmp"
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

// defaultBaseURL is where the app is hosted.
const defaultBaseURL = "https://boxjoints.edholm.dev"

func isFlagSet(name string) bool {
	set := false
	flag.Visit(func(f *flag.Flag) { set = set || f.Name == name })
	return set
}

func main() {
	addr := flag.String("addr", ":8080", "address to listen on")
	dev := flag.Bool("dev", false, "serve UI files from web/static on disk instead of the embedded copy")
	baseURL := flag.String("base-url", cmp.Or(os.Getenv("BOX_JOINTER_BASE_URL"), defaultBaseURL),
		"public URL for link previews; empty uses the request's host (env BOX_JOINTER_BASE_URL; -dev defaults to empty)")
	flag.Parse()

	// In -dev, links point at the dev server unless -base-url is given.
	if *dev && !isFlagSet("base-url") && os.Getenv("BOX_JOINTER_BASE_URL") == "" {
		*baseURL = ""
	}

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
		Handler:           server.New(static, server.Options{Version: version, BaseURL: *baseURL}),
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
