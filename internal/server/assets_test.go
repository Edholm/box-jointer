package server

import (
	"strings"
	"testing"
	"testing/fstest"
)

func newAssetServer() *srv {
	return &srv{static: fstest.MapFS{
		"index.html":          {Data: []byte(`<link href="{{asset "style.css"}}"><script src="{{asset "app.js"}}"></script>{"./preview3d.js": "{{asset "preview3d.js"}}"}`)},
		"style.css":           {Data: []byte("body{}")},
		"app.js":              {Data: []byte("init()")},
		"vendor/three/x.js":   {Data: []byte("three")},
		"preview3d.js":        {Data: []byte("preview")},
		"vendor/three/README": {Data: []byte("v")},
		"favicon-32.png":      {Data: []byte("\x89PNG")},
	}}
}

func TestIndexLinksHashedAssets(t *testing.T) {
	s := newAssetServer()
	h := New(s.static, Options{})
	rec := get(t, h, "/")
	body := rec.Body.String()
	for _, name := range []string{"style.css", "app.js", "preview3d.js"} {
		want := name + "?v=" + assetHash(s.static, name)
		if !strings.Contains(body, want) {
			t.Errorf("index.html = %q, want a link to %q", body, want)
		}
	}
	if got := rec.Header().Get("Cache-Control"); got != cacheRevalidate {
		t.Errorf("index Cache-Control = %q, want %q", got, cacheRevalidate)
	}
}

func TestStaticCacheControl(t *testing.T) {
	s := newAssetServer()
	h := New(s.static, Options{})
	hash := assetHash(s.static, "style.css")
	tests := []struct {
		url, want string
	}{
		{"/style.css?v=" + hash, cacheImmutable},
		{"/style.css?v=stale", cacheRevalidate},
		{"/style.css", cacheRevalidate},
		{"/preview3d.js", cacheRevalidate},
		{"/vendor/three/x.js", cacheVendor},
	}
	for _, tt := range tests {
		rec := get(t, h, tt.url)
		if rec.Code != 200 {
			t.Errorf("GET %s = %d", tt.url, rec.Code)
		}
		if got := rec.Header().Get("Cache-Control"); got != tt.want {
			t.Errorf("GET %s Cache-Control = %q, want %q", tt.url, got, tt.want)
		}
	}
}

func TestAssetHashChangesWithContent(t *testing.T) {
	a := assetHash(fstest.MapFS{"a.css": {Data: []byte("a")}}, "a.css")
	b := assetHash(fstest.MapFS{"a.css": {Data: []byte("b")}}, "a.css")
	if a == "" || a == b {
		t.Errorf("hashes %q and %q, want different and non-empty", a, b)
	}
	if got := assetHash(fstest.MapFS{}, "missing.css"); got != "" {
		t.Errorf("hash of a missing file = %q, want empty", got)
	}
}

func TestFaviconICO(t *testing.T) {
	s := newAssetServer()
	h := New(s.static, Options{})
	rec := get(t, h, "/favicon.ico")
	if rec.Code != 200 {
		t.Fatalf("GET /favicon.ico = %d, want 200", rec.Code)
	}
	if got := rec.Header().Get("Content-Type"); got != "image/png" {
		t.Errorf("Content-Type = %q, want image/png", got)
	}
	if got := rec.Body.String(); got != "\x89PNG" {
		t.Errorf("body = %q, want the PNG icon", got)
	}
}
