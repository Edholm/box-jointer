package server

import (
	"encoding/json/v2"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"testing/fstest"

	"github.com/Edholm/box-jointer/internal/jig"
)

func newTestServer() http.Handler {
	return New(fstest.MapFS{
		"index.html": {Data: []byte(`<!doctype html><title>{{.Title}}</title>` +
			`<meta property="og:description" content="{{.Description}}">` +
			`<meta property="og:url" content="{{.URL}}">` +
			`<meta property="og:image" content="{{.Image}}">`)},
	}, Options{Version: "v1.2.3"})
}

func get(t *testing.T, h http.Handler, url string) *httptest.ResponseRecorder {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, url, nil))
	return rec
}

func decode[T any](t *testing.T, rec *httptest.ResponseRecorder) T {
	t.Helper()
	var v T
	if err := json.Unmarshal(rec.Body.Bytes(), &v); err != nil {
		t.Fatalf("decode %q: %v", rec.Body.String(), err)
	}
	return v
}

func TestConfig(t *testing.T) {
	rec := get(t, newTestServer(), "/api/config")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	c := decode[configResponse](t, rec)
	if c.MaxKeys != jig.MaxKeys || c.AdjustableKeys != jig.AdjustableKeys || c.KeyPitchMM != jig.KeyPitchMM {
		t.Errorf("unexpected config %+v", c)
	}
	if len(c.Blades) != 3 || c.Blades[2].ID != "1-4" || c.Blades[2].MinRun != 3 {
		t.Errorf("unexpected blades %+v", c.Blades)
	}
}

func TestPlan(t *testing.T) {
	rec := get(t, newTestServer(), "/api/plan?width=150&blade=1-8")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d: %s", rec.Code, rec.Body)
	}
	if ct := rec.Header().Get("Content-Type"); ct != "application/json" {
		t.Errorf("Content-Type = %q", ct)
	}
	p := decode[planResponse](t, rec)
	if p.Keys != 45 || p.Aligned || !p.Fits {
		t.Errorf("keys/aligned/fits = %d/%v/%v, want 45/false/true", p.Keys, p.Aligned, p.Fits)
	}
	if len(p.Widths) != 2 || p.Widths[0].Keys != 45 {
		t.Errorf("widths = %+v", p.Widths)
	}
	if len(p.Suggestions) == 0 {
		t.Error("no suggestions")
	}
}

func TestPlanTwoPass(t *testing.T) {
	p := decode[planResponse](t, get(t, newTestServer(), "/api/plan?width=300"))
	if p.Keys != 90 || !p.Fits {
		t.Errorf("keys/fits = %d/%v, want 90/true", p.Keys, p.Fits)
	}
	if len(p.Suggestions) == 0 {
		t.Error("no suggestions")
	}
	for _, l := range p.Suggestions {
		if err := l.Validate(); err != nil {
			t.Errorf("suggestion %v: %v", l, err)
		}
	}
}

func TestPlanDefaultsBlade(t *testing.T) {
	p := decode[planResponse](t, get(t, newTestServer(), "/api/plan?width=100"))
	if p.Blade != "1-8" {
		t.Errorf("blade = %q, want 1-8", p.Blade)
	}
}

func TestPlanTooWideHasEmptyLists(t *testing.T) {
	rec := get(t, newTestServer(), "/api/plan?width=500")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	body := rec.Body.String()
	for _, field := range []string{`"widths":[]`, `"suggestions":[]`, `"fits":false`} {
		if !strings.Contains(body, field) {
			t.Errorf("body %s missing %s", body, field)
		}
	}
}

func TestPlanBadRequest(t *testing.T) {
	for _, url := range []string{
		"/api/plan",
		"/api/plan?width=abc",
		"/api/plan?width=-5",
		"/api/plan?width=0",
		"/api/plan?width=NaN",
		"/api/plan?width=100&blade=2-8",
	} {
		rec := get(t, newTestServer(), url)
		if rec.Code != http.StatusBadRequest {
			t.Errorf("%s: status = %d, want 400", url, rec.Code)
			continue
		}
		if e := decode[map[string]string](t, rec); e["error"] == "" {
			t.Errorf("%s: missing error message", url)
		}
	}
}

func TestStatic(t *testing.T) {
	rec := get(t, newTestServer(), "/")
	if rec.Code != http.StatusOK || !strings.Contains(rec.Body.String(), "<title>Box Jointer") {
		t.Errorf("GET / = %d %q", rec.Code, rec.Body)
	}
}

func TestMethodNotAllowed(t *testing.T) {
	rec := httptest.NewRecorder()
	newTestServer().ServeHTTP(rec, httptest.NewRequest(http.MethodPost, "/api/plan?width=100", nil))
	if rec.Code != http.StatusMethodNotAllowed {
		t.Errorf("POST status = %d, want 405", rec.Code)
	}
}

func TestHealth(t *testing.T) {
	rec := get(t, newTestServer(), "/health")
	if rec.Code != http.StatusOK {
		t.Fatalf("status = %d", rec.Code)
	}
	h := decode[map[string]string](t, rec)
	if h["status"] != "ok" || h["version"] != "v1.2.3" {
		t.Errorf("health = %v", h)
	}
}
