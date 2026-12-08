package jig

import (
	"math"
	"slices"
)

// WidthOption is a board width that lines up with whole keys.
type WidthOption struct {
	Keys    int
	WidthMM float64
	// DeltaMM is WidthMM minus the requested width.
	DeltaMM float64
}

func newWidthOption(keys int, requestedMM float64) WidthOption {
	w := KeysToMM(keys)
	return WidthOption{Keys: keys, WidthMM: w, DeltaMM: w - requestedMM}
}

// minKeys is the narrowest board that fits a joint: two runs at the minimum.
func minKeys(b Blade) int { return 2 * b.MinRun() }

// RecommendWidths returns the nearest key-aligned widths below and above mm
// that the jig can cut with blade b, nearest first. If mm is already aligned,
// it returns that width alone.
func RecommendWidths(mm float64, b Blade) []WidthOption {
	if IsAligned(mm) {
		k := MMToKeys(mm)
		if k < minKeys(b) || k > MaxKeys {
			return nil
		}
		return []WidthOption{newWidthOption(k, mm)}
	}
	exact := mm / KeyPitchMM
	var opts []WidthOption
	for _, k := range []int{int(math.Floor(exact)), int(math.Ceil(exact))} {
		if k >= minKeys(b) && k <= MaxKeys {
			opts = append(opts, newWidthOption(k, mm))
		}
	}
	slices.SortFunc(opts, func(a, b WidthOption) int {
		return cmpAbs(a.DeltaMM, b.DeltaMM)
	})
	return opts
}

// EqualWidths returns up to n key-aligned widths nearest mm where every run
// can be exactly the same size with an odd number of runs (at least three),
// so both edges get identical fingers. Nearest first.
func EqualWidths(mm float64, b Blade, n int) []WidthOption {
	var opts []WidthOption
	for k := minKeys(b); k <= MaxKeys; k++ {
		if hasEqualSplit(k, b) {
			opts = append(opts, newWidthOption(k, mm))
		}
	}
	slices.SortStableFunc(opts, func(a, b WidthOption) int {
		return cmpAbs(a.DeltaMM, b.DeltaMM)
	})
	return opts[:min(n, len(opts))]
}

func hasEqualSplit(keys int, b Blade) bool {
	for runs := 3; keys/runs >= b.MinRun(); runs += 2 {
		if keys%runs == 0 {
			return true
		}
	}
	return false
}

func cmpAbs(a, b float64) int {
	a, b = math.Abs(a), math.Abs(b)
	switch {
	case a < b:
		return -1
	case a > b:
		return 1
	}
	return 0
}

// Equal splits keys into runs as evenly as possible. Leftover keys go to
// mirrored pairs from the edges inward, plus the centre run if needed, so a
// layout with an odd number of runs is always symmetrical.
func Equal(keys, runs int) Layout {
	if runs <= 0 {
		return nil
	}
	l := make(Layout, runs)
	base, rem := keys/runs, keys%runs
	for i := range l {
		l[i] = base
	}
	if rem%2 == 1 {
		l[runs/2]++
		rem--
	}
	for i := 0; rem > 0; i++ {
		l[i]++
		l[runs-1-i]++
		rem -= 2
	}
	return l
}

// suggestTargetsMM are the approximate finger widths suggestions aim for.
var suggestTargetsMM = []float64{6, 10, 13, 20, 25}

// Suggest returns valid, symmetrical layouts for a board of keys width,
// from fine to coarse fingers. Duplicates are removed.
func Suggest(keys int, b Blade) []Layout {
	var out []Layout
	seen := map[int]bool{}
	for _, target := range suggestTargetsMM {
		runs := nearestOdd(KeysToMM(keys) / target)
		for runs >= 3 && keys/runs < b.MinRun() {
			runs -= 2
		}
		if runs < 3 || seen[runs] {
			continue
		}
		l := Equal(keys, runs)
		if l.Validate() != nil || len(l.ShortRuns(b)) > 0 {
			continue
		}
		seen[runs] = true
		out = append(out, l)
	}
	slices.SortFunc(out, func(a, b Layout) int { return len(b) - len(a) })
	return out
}

func nearestOdd(x float64) int {
	n := int(math.Round((x-1)/2))*2 + 1
	return max(n, 1)
}
