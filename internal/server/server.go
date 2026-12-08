// Package server serves the box-jointer web UI and its JSON API.
package server

import (
	"encoding/json/v2"
	"io/fs"
	"log"
	"math"
	"net/http"
	"strconv"

	"github.com/Edholm/box-jointer/internal/jig"
)

// Options configures the server.
type Options struct {
	// Version is reported by /health.
	Version string
	// BaseURL, such as https://boxjoints.example.com, is used for absolute
	// links in link-preview meta tags. Empty means the request's own host.
	BaseURL string
}

type srv struct {
	static fs.FS
	opts   Options
}

// New returns the app's HTTP handler. static holds the UI files, with
// index.html at its root. index.html is rendered as an html/template (see
// meta.go).
func New(static fs.FS, opts Options) http.Handler {
	s := &srv{static: static, opts: opts}
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health", func(w http.ResponseWriter, _ *http.Request) {
		writeJSON(w, http.StatusOK, map[string]string{"status": "ok", "version": opts.Version})
	})
	mux.HandleFunc("GET /api/config", handleConfig)
	mux.HandleFunc("GET /api/plan", handlePlan)
	mux.HandleFunc("GET /{$}", s.handleIndex)
	mux.HandleFunc("GET /og.png", handleOGImage)
	mux.HandleFunc("GET /favicon.ico", s.handleFaviconICO)
	mux.Handle("GET /", s.staticHandler())
	return mux
}

type bladeJSON struct {
	ID     string `json:"id"`
	Name   string `json:"name"`
	MinRun int    `json:"minRun"`
	// ThicknessMM is the nominal blade thickness, for showing next to the
	// imperial name.
	ThicknessMM float64 `json:"thicknessMM"`
}

type configResponse struct {
	KeyPitchMM       float64     `json:"keyPitchMM"`
	AdjustableKeys   int         `json:"adjustableKeys"`
	MaxKeys          int         `json:"maxKeys"`
	AlignToleranceMM float64     `json:"alignToleranceMM"`
	Blades           []bladeJSON `json:"blades"`
}

func handleConfig(w http.ResponseWriter, _ *http.Request) {
	resp := configResponse{
		KeyPitchMM:       jig.KeyPitchMM,
		AdjustableKeys:   jig.AdjustableKeys,
		MaxKeys:          jig.MaxKeys,
		AlignToleranceMM: jig.AlignToleranceMM,
	}
	for _, b := range jig.Blades {
		resp.Blades = append(resp.Blades, bladeJSON{ID: b.ID(), Name: b.String(), MinRun: b.MinRun(), ThicknessMM: b.ThicknessMM()})
	}
	writeJSON(w, http.StatusOK, resp)
}

type widthJSON struct {
	Keys    int     `json:"keys"`
	WidthMM float64 `json:"widthMM"`
	DeltaMM float64 `json:"deltaMM"`
}

type planResponse struct {
	RequestedMM float64 `json:"requestedMM"`
	Blade       string  `json:"blade"`
	// Keys is the requested width rounded to whole keys.
	Keys    int  `json:"keys"`
	Aligned bool `json:"aligned"`
	// Fits reports whether Keys is within what the jig can cut with the blade.
	Fits        bool         `json:"fits"`
	Widths      []widthJSON  `json:"widths"`
	EqualWidths []widthJSON  `json:"equalWidths"`
	Suggestions []jig.Layout `json:"suggestions"`
}

const maxEqualWidths = 2

func handlePlan(w http.ResponseWriter, r *http.Request) {
	q := r.URL.Query()
	mm, err := strconv.ParseFloat(q.Get("width"), 64)
	if err != nil || mm <= 0 || math.IsInf(mm, 0) || math.IsNaN(mm) {
		writeError(w, http.StatusBadRequest, "width must be a positive number of millimetres")
		return
	}
	blade := jig.Blade1_8
	if id := q.Get("blade"); id != "" {
		if blade, err = jig.ParseBlade(id); err != nil {
			writeError(w, http.StatusBadRequest, err.Error())
			return
		}
	}
	keys := jig.MMToKeys(mm)
	resp := planResponse{
		RequestedMM: mm,
		Blade:       blade.ID(),
		Keys:        keys,
		Aligned:     jig.IsAligned(mm),
		Fits:        keys >= 2*blade.MinRun() && keys <= jig.MaxKeys,
		Widths:      toWidthJSON(jig.RecommendWidths(mm, blade)),
		EqualWidths: toWidthJSON(jig.EqualWidths(mm, blade, maxEqualWidths)),
	}
	if resp.Fits {
		resp.Suggestions = jig.Suggest(keys, blade)
	}
	writeJSON(w, http.StatusOK, resp)
}

func toWidthJSON(opts []jig.WidthOption) []widthJSON {
	out := make([]widthJSON, len(opts))
	for i, o := range opts {
		out[i] = widthJSON{Keys: o.Keys, WidthMM: o.WidthMM, DeltaMM: o.DeltaMM}
	}
	return out
}

// writeJSON writes v as JSON. json/v2 encodes nil slices as [], so clients
// never see null for list fields.
func writeJSON(w http.ResponseWriter, status int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(status)
	if err := json.MarshalWrite(w, v); err != nil {
		log.Printf("write response: %v", err)
	}
}

func writeError(w http.ResponseWriter, status int, msg string) {
	writeJSON(w, status, map[string]string{"error": msg})
}
