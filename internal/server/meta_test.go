package server

import (
	"bytes"
	"image/png"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestIndexMetaDefault(t *testing.T) {
	rec := get(t, newTestServer(), "/")
	body := rec.Body.String()
	for _, want := range []string{
		"<title>Box Jointer: box joint layouts for the Adjusta-Joint</title>",
		`content="http://example.com/"`,
		`content="http://example.com/og.png"`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("body missing %s:\n%s", want, body)
		}
	}
}

func TestIndexMetaLayout(t *testing.T) {
	rec := get(t, newTestServer(), "/?w=150&b=1-4&l=5.4.4.4.4.4.4.4.4.4.4")
	body := rec.Body.String()
	for _, want := range []string{
		"Box joint layout for a ≈150.5 mm board",
		"11 fingers and sockets of ≈13.5 mm on a 1/4&#34; blade, 45 keys",
		`content="http://example.com/og.png?l=5.4.4.4.4.4.4.4.4.4.4"`,
		`content="http://example.com/?w=150&amp;b=1-4&amp;l=5.4.4.4.4.4.4.4.4.4.4"`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("body missing %s:\n%s", want, body)
		}
	}
}

func TestIndexMetaTwoPass(t *testing.T) {
	body := get(t, newTestServer(), "/?w=300&l=6.6.6.6.6.6.6.6.6.6.6.6.6.6.6").Body.String()
	want := "15 fingers and sockets of ≈20 mm on a 1/8&#34; blade, 90 keys on the Adjusta-Joint, cut from both edges."
	if !strings.Contains(body, want) {
		t.Errorf("body missing %s:\n%s", want, body)
	}
}

func TestIndexMetaEscapes(t *testing.T) {
	rec := get(t, newTestServer(), `/?l="><script>`)
	if strings.Contains(rec.Body.String(), "<script>") {
		t.Errorf("unescaped input in %s", rec.Body)
	}
}

func TestIndexMetaBadLayoutFallsBack(t *testing.T) {
	for _, l := range []string{"abc", "64", "32.32", "5", "38.39.38"} {
		body := get(t, newTestServer(), "/?l="+l).Body.String()
		if !strings.Contains(body, "<title>Box Jointer: box joint") {
			t.Errorf("l=%s: expected default title, got %s", l, body)
		}
	}
}

func TestBaseURL(t *testing.T) {
	r := httptest.NewRequest(http.MethodGet, "/", nil)
	r.Host = "boxjoints.example"
	if got := baseURL("", r); got != "http://boxjoints.example" {
		t.Errorf("baseURL = %q", got)
	}
	r.Header.Set("X-Forwarded-Proto", "https")
	if got := baseURL("", r); got != "https://boxjoints.example" {
		t.Errorf("baseURL behind proxy = %q", got)
	}
	if got := baseURL("https://bj.example/", r); got != "https://bj.example" {
		t.Errorf("configured baseURL = %q", got)
	}
}

func TestOGImage(t *testing.T) {
	for _, url := range []string{"/og.png", "/og.png?l=21.21.21", "/og.png?l=junk"} {
		rec := get(t, newTestServer(), url)
		if rec.Code != http.StatusOK || rec.Header().Get("Content-Type") != "image/png" {
			t.Fatalf("%s: %d %s", url, rec.Code, rec.Header().Get("Content-Type"))
		}
		img, err := png.Decode(bytes.NewReader(rec.Body.Bytes()))
		if err != nil {
			t.Fatalf("%s: %v", url, err)
		}
		if b := img.Bounds(); b.Dx() != ogWidth || b.Dy() != ogHeight {
			t.Errorf("%s: size %v", url, b)
		}
	}
}
