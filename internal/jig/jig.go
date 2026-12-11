// Package jig models the Woodpeckers Adjusta-Joint template and box joint
// layouts for it.
//
// All layout math is done in whole keys. Lengths (mm) are only for input and
// display. Keys 1..AdjustableKeys can each be flipped Toward or Away. The
// left-most key (key 0) is a fixed stop that sticks out on both sides of the
// template; the stylus rests against it at the board's reference edge. It is
// not part of any layout: a layout's first run starts at key 1.
//
// A board wider than the template is cut in two passes: once with each edge
// against the fence, each pass stopping at the board's centre line. The same
// template serves both passes, so such a layout must be symmetrical.
package jig

import (
	"errors"
	"fmt"
	"math"
	"strconv"
	"strings"
)

const (
	// AdjustableKeys is the number of flippable keys on the template, and so
	// the widest layout cut in one pass. The fixed end keys add no width.
	AdjustableKeys = 62
	// MaxKeys is the widest layout, cut in two passes (see TwoPass). The
	// template reaches 2 x 62 keys from the two edges, but Woodpeckers states
	// 15" (381 mm) for a board turned around, so the limit is the most keys
	// within that.
	MaxKeys = 114
	// MaxWidthMM is Woodpeckers' stated maximum board width, 15".
	MaxWidthMM = 15 * 25.4
	// KeyPitchMM is the measured width of one key (207.12 mm / 62).
	KeyPitchMM = 207.12 / AdjustableKeys
	// AlignToleranceMM is how far a width may be off a whole key and still
	// count as aligned.
	AlignToleranceMM = 0.25
)

// Blade is a supported flat-top blade (and matching stylus) thickness.
type Blade int

const (
	Blade1_8  Blade = iota // 1/8"
	Blade3_16              // 3/16"
	Blade1_4               // 1/4"
)

func (b Blade) String() string {
	switch b {
	case Blade1_8:
		return `1/8"`
	case Blade3_16:
		return `3/16"`
	case Blade1_4:
		return `1/4"`
	}
	return fmt.Sprintf("Blade(%d)", int(b))
}

// Blades lists the supported blades, thinnest first.
var Blades = []Blade{Blade1_8, Blade3_16, Blade1_4}

// ID is a URL-safe identifier such as "1-8".
func (b Blade) ID() string {
	switch b {
	case Blade1_8:
		return "1-8"
	case Blade3_16:
		return "3-16"
	case Blade1_4:
		return "1-4"
	}
	return ""
}

// ParseBlade parses a Blade ID as returned by Blade.ID.
func ParseBlade(id string) (Blade, error) {
	for _, b := range Blades {
		if b.ID() == id {
			return b, nil
		}
	}
	return 0, fmt.Errorf("unknown blade %q", id)
}

// MinRun is the manual's minimum number of keys per finger (and therefore
// per socket, since a socket on one board is a finger on the other).
// Suggestions keep to it; a layout that doesn't only gets a warning.
func (b Blade) MinRun() int {
	if b == Blade1_4 {
		return 3
	}
	return 2
}

// ThicknessMM is the blade's nominal thickness in millimetres
// (1/8" = 3.175 mm).
func (b Blade) ThicknessMM() float64 {
	switch b {
	case Blade1_8:
		return 25.4 / 8
	case Blade3_16:
		return 25.4 * 3 / 16
	case Blade1_4:
		return 25.4 / 4
	}
	return 0
}

// Orientation is which way a key faces.
type Orientation int

const (
	// Toward faces the user: cut "A". Toward keys are fingers on board A.
	Toward Orientation = iota
	// Away faces the sliding table: cut "B". Away keys are fingers on board B.
	Away
)

func (o Orientation) String() string {
	if o == Away {
		return "away"
	}
	return "toward"
}

// Layout is a run-length list of alternating key runs, starting at the
// reference edge (key 1) with a Toward run.
type Layout []int

// Keys is the total number of keys the layout spans.
func (l Layout) Keys() int {
	n := 0
	for _, r := range l {
		n += r
	}
	return n
}

// RunOrientation reports the orientation of run i.
func RunOrientation(i int) Orientation {
	if i%2 == 0 {
		return Toward
	}
	return Away
}

// TwoPass reports whether a board of keys is wider than the template, so it
// is cut from both edges: once with each edge against the fence.
func TwoPass(keys int) bool { return keys > AdjustableKeys }

// Symmetric reports whether the layout reads the same from both edges: an odd
// number of runs (so both edges start with a Toward run) that mirror each
// other. Only a symmetrical layout can be cut in two passes with one template.
func (l Layout) Symmetric() bool {
	if len(l)%2 == 0 {
		return false
	}
	for i := range len(l) / 2 {
		if l[i] != l[len(l)-1-i] {
			return false
		}
	}
	return true
}

// Validation errors.
var (
	ErrTooFewRuns   = errors.New("a box joint needs at least two runs")
	ErrTooWide      = fmt.Errorf("layout is wider than the jig can cut (%d keys)", MaxKeys)
	ErrEmptyRun     = errors.New("every run needs at least one key")
	ErrNotSymmetric = fmt.Errorf("a layout wider than the template (%d keys) must be symmetrical", AdjustableKeys)
)

// Validate checks the layout against the jig's hard limits. Runs shorter than
// the blade's minimum are allowed (a thin blade can cut a 1-key socket); see
// ShortRuns.
func (l Layout) Validate() error {
	if len(l) < 2 {
		return ErrTooFewRuns
	}
	if l.Keys() > MaxKeys {
		return ErrTooWide
	}
	for _, r := range l {
		if r < 1 {
			return ErrEmptyRun
		}
	}
	if TwoPass(l.Keys()) && !l.Symmetric() {
		return ErrNotSymmetric
	}
	return nil
}

// ShortRuns returns the indices of runs narrower than the manual's minimum
// for the blade (MinRun). These are a warning, not an error.
func (l Layout) ShortRuns(b Blade) []int {
	var out []int
	for i, r := range l {
		if r < b.MinRun() {
			out = append(out, i)
		}
	}
	return out
}

// Template returns the orientation of each adjustable key, index 0 being
// key 1. Keys beyond the layout are reported as Toward; they are past the
// board's edge and don't matter. A two-pass layout fills all the keys with
// its first AdjustableKeys keys; being symmetrical, it reads the same from
// the other edge in the second pass.
func (l Layout) Template() [AdjustableKeys]Orientation {
	var t [AdjustableKeys]Orientation
	idx := 0
	for i, r := range l {
		for range r {
			if idx < AdjustableKeys {
				t[idx] = RunOrientation(i)
			}
			idx++
		}
	}
	return t
}

// Segment is one finger or socket on a board.
type Segment struct {
	Keys   int
	Finger bool
}

// Board returns the fingers and sockets of board A or B, from the reference
// edge. Both boards share the run order; only finger/socket swaps.
func (l Layout) Board(cut Orientation) []Segment {
	s := make([]Segment, len(l))
	for i, r := range l {
		s[i] = Segment{Keys: r, Finger: RunOrientation(i) == cut}
	}
	return s
}

// KeysToMM converts a key count to an approximate length in mm.
func KeysToMM(keys int) float64 { return float64(keys) * KeyPitchMM }

// MMToKeys converts a length to the nearest whole number of keys.
func MMToKeys(mm float64) int { return int(math.Round(mm / KeyPitchMM)) }

// IsAligned reports whether mm is within AlignToleranceMM of a whole key.
func IsAligned(mm float64) bool {
	return math.Abs(mm-KeysToMM(MMToKeys(mm))) <= AlignToleranceMM
}

// ParseLayout parses runs separated by dots, as in "5.4.4", the format the UI
// keeps in its URL. It only checks the syntax and that the layout fits the
// jig (MaxKeys); use Validate for the other rules.
func ParseLayout(s string) (Layout, error) {
	if s == "" {
		return nil, errors.New("empty layout")
	}
	var l Layout
	total := 0
	for part := range strings.SplitSeq(s, ".") {
		n, err := strconv.Atoi(part)
		if err != nil || n <= 0 {
			return nil, fmt.Errorf("bad run %q", part)
		}
		total += n
		if total > MaxKeys {
			return nil, ErrTooWide
		}
		l = append(l, n)
	}
	return l, nil
}

// String formats the layout as ParseLayout reads it.
func (l Layout) String() string {
	parts := make([]string, len(l))
	for i, r := range l {
		parts[i] = strconv.Itoa(r)
	}
	return strings.Join(parts, ".")
}
