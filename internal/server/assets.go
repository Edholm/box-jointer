package server

import (
	"crypto/sha256"
	"encoding/hex"
	"io/fs"
	"net/http"
	"strings"
)

// Caching. A CDN in front of the app (Cloudflare) caches static files for
// hours when the origin says nothing, which mixed a new index.html with old
// CSS and JS after a deploy. So every response says how long it may be kept:
//
//   - index.html links its CSS and JS with a content hash (?v=...). A request
//     whose hash matches the file may be cached for a year.
//   - The vendored three.js files only change with a dependency update, so a
//     day is fine.
//   - Everything else must be revalidated (no-cache). Cloudflare still hands
//     browsers max-age=14400 for .js and .css files, so every script the page
//     loads goes through assetURL, preview3d.js via the import map.
const (
	cacheImmutable  = "public, max-age=31536000, immutable"
	cacheVendor     = "public, max-age=86400"
	cacheRevalidate = "no-cache"
)

// assetHash is a short content hash of a static file, or "" if it can't be
// read.
func assetHash(static fs.FS, name string) string {
	b, err := fs.ReadFile(static, name)
	if err != nil {
		return ""
	}
	sum := sha256.Sum256(b)
	return hex.EncodeToString(sum[:6])
}

// assetURL is name with its content hash, for use in index.html:
// "style.css?v=1a2b3c4d5e6f".
func (s *srv) assetURL(name string) string {
	h := assetHash(s.static, name)
	if h == "" {
		return name
	}
	return name + "?v=" + h
}

// staticHandler serves the static files with Cache-Control set (see above).
func (s *srv) staticHandler() http.Handler {
	files := http.FileServerFS(s.static)
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		name := strings.TrimPrefix(r.URL.Path, "/")
		cc := cacheRevalidate
		switch {
		case strings.HasPrefix(name, "vendor/"):
			cc = cacheVendor
		case r.URL.Query().Has("v"):
			if v := r.URL.Query().Get("v"); v != "" && v == assetHash(s.static, name) {
				cc = cacheImmutable
			}
		}
		w.Header().Set("Cache-Control", cc)
		files.ServeHTTP(w, r)
	})
}

// handleFaviconICO serves the PNG icon at /favicon.ico, for browsers and
// crawlers that ask for it instead of reading the page's icon links.
func (s *srv) handleFaviconICO(w http.ResponseWriter, r *http.Request) {
	b, err := fs.ReadFile(s.static, "favicon-32.png")
	if err != nil {
		http.NotFound(w, r)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	w.Header().Set("Cache-Control", cacheVendor)
	w.Write(b)
}
