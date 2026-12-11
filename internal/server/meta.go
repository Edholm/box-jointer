package server

import (
	"bytes"
	"fmt"
	"html/template"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"io/fs"
	"log"
	"math"
	"net/http"
	"net/url"
	"slices"
	"strconv"
	"strings"

	"github.com/Edholm/box-jointer/internal/jig"
)

// Link previews (Slack, iMessage, Discord, ...) read Open Graph and Twitter
// card meta tags from the page's HTML, without running JavaScript. So the
// server renders index.html as a template with tags that describe the layout
// in the URL, and draws a PNG of it for og:image.

// share is what a shared link describes, from the UI's URL parameters
// (w, b and l; see syncURL in app.js).
type share struct {
	layout jig.Layout
	blade  jig.Blade
	// custom is false when the URL had no valid layout and a default is shown.
	custom bool
}

// defaultShare is used for links without a layout: 45 keys in 11 runs.
func defaultShare() share {
	return share{layout: jig.Equal(45, 11), blade: jig.Blade1_8}
}

func parseShare(q url.Values) share {
	s := defaultShare()
	if b, err := jig.ParseBlade(q.Get("b")); err == nil {
		s.blade = b
	}
	if l, err := jig.ParseLayout(q.Get("l")); err == nil && l.Validate() == nil {
		s.layout, s.custom = l, true
	}
	return s
}

// approxMM formats a length like the UI does: rounded to 0.5 mm.
func approxMM(mm float64) string {
	return "≈" + strconv.FormatFloat(math.Round(mm*2)/2, 'f', -1, 64) + " mm"
}

func (s share) title() string {
	if !s.custom {
		return "Box Jointer: box joint layouts for the Adjusta-Joint"
	}
	return fmt.Sprintf("Box joint layout for a %s board", approxMM(jig.KeysToMM(s.layout.Keys())))
}

func (s share) description() string {
	if !s.custom {
		return "Plan box joint layouts for the Woodpeckers Adjusta-Joint: enter a board width, " +
			"pick or edit a layout, preview the box in 3D and print a key-by-key template."
	}
	runs := slices.Clone(s.layout)
	slices.Sort(runs)
	median := runs[len(runs)/2]
	passes := ""
	if jig.TwoPass(s.layout.Keys()) {
		passes = ", cut from both edges"
	}
	return fmt.Sprintf("%d fingers and sockets of %s on a %s blade, %d keys on the Adjusta-Joint%s. "+
		"Open to edit, preview in 3D or print the template.",
		len(s.layout), approxMM(jig.KeysToMM(median)), s.blade, s.layout.Keys(), passes)
}

// query returns the parameters for og.png.
func (s share) query() string {
	if !s.custom {
		return ""
	}
	return "?" + url.Values{"l": {s.layout.String()}}.Encode()
}

type indexData struct {
	Title, Description, URL, Image string
	ImageWidth, ImageHeight        int
}

// baseURL is the scheme and host links should use: the configured one, or
// the request's own (honouring a reverse proxy's X-Forwarded-Proto).
func baseURL(configured string, r *http.Request) string {
	if configured != "" {
		return strings.TrimRight(configured, "/")
	}
	scheme := "http"
	if r.TLS != nil || r.Header.Get("X-Forwarded-Proto") == "https" {
		scheme = "https"
	}
	return scheme + "://" + r.Host
}

func (s *srv) handleIndex(w http.ResponseWriter, r *http.Request) {
	// Parsed per request: it's small, and -dev serves it from disk.
	src, err := fs.ReadFile(s.static, "index.html")
	if err != nil {
		http.Error(w, "index.html missing", http.StatusInternalServerError)
		return
	}
	tmpl, err := template.New("index").Funcs(template.FuncMap{"asset": s.assetURL}).Parse(string(src))
	if err != nil {
		log.Printf("parse index.html: %v", err)
		http.Error(w, "bad index.html", http.StatusInternalServerError)
		return
	}
	sh := parseShare(r.URL.Query())
	base := baseURL(s.opts.BaseURL, r)
	data := indexData{
		Title:       sh.title(),
		Description: sh.description(),
		URL:         base + r.URL.RequestURI(),
		Image:       base + "/og.png" + sh.query(),
		ImageWidth:  ogWidth,
		ImageHeight: ogHeight,
	}
	var buf bytes.Buffer
	if err := tmpl.Execute(&buf, data); err != nil {
		log.Printf("render index.html: %v", err)
		http.Error(w, "render failed", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "text/html; charset=utf-8")
	w.Header().Set("Cache-Control", cacheRevalidate)
	_, _ = buf.WriteTo(w)
}

// ---------- og:image ----------

const (
	ogWidth  = 1200
	ogHeight = 630
)

var (
	ogBackground = color.RGBA{0xf6, 0xf3, 0xee, 0xff}
	ogWoodA      = color.RGBA{0xe2, 0xb7, 0x7c, 0xff}
	ogWoodB      = color.RGBA{0xc9, 0x96, 0x5a, 0xff}
	ogEdge       = color.RGBA{0x5a, 0x3a, 0x1c, 0xff}
	ogAccent     = color.RGBA{0xb5, 0x56, 0x1c, 0xff}
)

// drawBoard draws one board end: a body with fingers on the runs where cut
// has fingers, between x0 and x0+width with its fingertips at y.
func drawBoard(img draw.Image, l jig.Layout, cut jig.Orientation, x0, y, width, fingerH, bodyH int, wood color.Color) {
	const edge = 4
	keys := l.Keys()
	px := func(k int) int { return x0 + int(math.Round(float64(k)*float64(width)/float64(keys))) }
	rects := []image.Rectangle{image.Rect(x0, y+fingerH, x0+width, y+fingerH+bodyH)}
	k := 0
	for i, r := range l {
		if jig.RunOrientation(i) == cut {
			rects = append(rects, image.Rect(px(k), y, px(k+r), y+fingerH))
		}
		k += r
	}
	for _, rc := range rects { // outline: the shape grown by the edge width
		draw.Draw(img, rc.Inset(-edge), image.NewUniform(ogEdge), image.Point{}, draw.Src)
	}
	for _, rc := range rects {
		draw.Draw(img, rc, image.NewUniform(wood), image.Point{}, draw.Src)
	}
}

// renderOGImage draws boards A and B of the layout.
func renderOGImage(l jig.Layout) *image.RGBA {
	img := image.NewRGBA(image.Rect(0, 0, ogWidth, ogHeight))
	draw.Draw(img, img.Bounds(), image.NewUniform(ogBackground), image.Point{}, draw.Src)
	const (
		margin  = 90
		fingerH = 70
		bodyH   = 95
	)
	width := ogWidth - 2*margin
	drawBoard(img, l, jig.Toward, margin, 110, width, fingerH, bodyH, ogWoodA)
	drawBoard(img, l, jig.Away, margin, 360, width, fingerH, bodyH, ogWoodB)
	// Accent bar along the bottom.
	draw.Draw(img, image.Rect(0, ogHeight-18, ogWidth, ogHeight), image.NewUniform(ogAccent), image.Point{}, draw.Src)
	return img
}

func handleOGImage(w http.ResponseWriter, r *http.Request) {
	sh := parseShare(r.URL.Query())
	var buf bytes.Buffer
	if err := png.Encode(&buf, renderOGImage(sh.layout)); err != nil {
		http.Error(w, "encode failed", http.StatusInternalServerError)
		return
	}
	w.Header().Set("Content-Type", "image/png")
	// The image only depends on the URL.
	w.Header().Set("Cache-Control", "public, max-age=86400, immutable")
	_, _ = buf.WriteTo(w)
}
