// Command box-jointer serves a web app for planning box joints on the
// Woodpeckers Adjusta-Joint.
package main

import (
	"context"
	"errors"
	"flag"
	"log"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/Edholm/box-jointer/internal/server"
	"github.com/Edholm/box-jointer/web"
)

func main() {
	addr := flag.String("addr", ":8080", "address to listen on")
	dev := flag.Bool("dev", false, "serve UI files from web/static on disk instead of the embedded copy")
	flag.Parse()

	static := web.Static()
	if *dev {
		static = os.DirFS("web/static")
	}

	srv := &http.Server{
		Addr:              *addr,
		Handler:           server.New(static),
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	go func() {
		log.Printf("listening on %s", *addr)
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
