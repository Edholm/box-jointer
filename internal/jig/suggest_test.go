package jig

import (
	"slices"
	"testing"
)

func optionKeys(opts []WidthOption) []int {
	k := make([]int, len(opts))
	for i, o := range opts {
		k[i] = o.Keys
	}
	return k
}

func TestRecommendWidths(t *testing.T) {
	tests := []struct {
		name string
		mm   float64
		b    Blade
		want []int
	}{
		{"between keys, nearest first", 150, Blade1_8, []int{45, 44}},
		{"closer to lower", KeysToMM(44) + 0.5, Blade1_8, []int{44, 45}},
		{"already aligned", KeysToMM(30) + 0.1, Blade1_8, []int{30}},
		{"too narrow", 10, Blade1_8, nil},
		{"narrowest allowed", KeysToMM(4), Blade1_8, []int{4}},
		{"narrowest for quarter blade", KeysToMM(5), Blade1_4, nil},
		{"one pass to two", KeysToMM(62) + 1, Blade1_8, []int{62, 63}},
		{"two passes", 300, Blade1_8, []int{90, 89}},
		{"near max", KeysToMM(113) + 1, Blade1_8, []int{113, 114}},
		{"just over max", KeysToMM(MaxKeys) + 1, Blade1_8, []int{MaxKeys}},
		{"far too wide", 500, Blade1_8, nil},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := RecommendWidths(tt.mm, tt.b)
			if k := optionKeys(got); !slices.Equal(k, tt.want) {
				t.Fatalf("RecommendWidths(%v) keys = %v, want %v", tt.mm, k, tt.want)
			}
			for _, o := range got {
				if !IsAligned(o.WidthMM) {
					t.Errorf("option %v is not aligned", o)
				}
				if d := o.WidthMM - tt.mm; d != o.DeltaMM {
					t.Errorf("DeltaMM = %v, want %v", o.DeltaMM, d)
				}
			}
		})
	}
}

func TestEqualWidths(t *testing.T) {
	tests := []struct {
		name string
		mm   float64
		b    Blade
		n    int
		want []int
	}{
		{"45 keys is 5x9", 150, Blade1_8, 2, []int{45, 44}},
		{"53 is prime", KeysToMM(53), Blade1_8, 2, []int{52, 54}},
		{"quarter blade needs 3-key runs", KeysToMM(9), Blade1_4, 1, []int{9}},
		{"quarter blade skips 8", KeysToMM(8), Blade1_4, 1, []int{9}},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			got := optionKeys(EqualWidths(tt.mm, tt.b, tt.n))
			if !slices.Equal(got, tt.want) {
				t.Errorf("EqualWidths(%v) = %v, want %v", tt.mm, got, tt.want)
			}
		})
	}
}

func TestEqual(t *testing.T) {
	tests := []struct {
		keys, runs int
		want       Layout
	}{
		{45, 5, Layout{9, 9, 9, 9, 9}},
		{44, 5, Layout{9, 9, 8, 9, 9}},
		{10, 3, Layout{3, 4, 3}},
		{45, 7, Layout{7, 6, 6, 7, 6, 6, 7}},
		{9, 2, Layout{4, 5}},
		{10, 0, nil},
	}
	for _, tt := range tests {
		got := Equal(tt.keys, tt.runs)
		if !slices.Equal(got, tt.want) {
			t.Errorf("Equal(%d, %d) = %v, want %v", tt.keys, tt.runs, got, tt.want)
		}
	}
}

func TestEqualIsSymmetricForOddRuns(t *testing.T) {
	for keys := 3; keys <= MaxKeys; keys++ {
		for runs := 3; runs <= keys; runs += 2 {
			l := Equal(keys, runs)
			if l.Keys() != keys {
				t.Fatalf("Equal(%d, %d) sums to %d", keys, runs, l.Keys())
			}
			r := slices.Clone(l)
			slices.Reverse(r)
			if !slices.Equal(l, r) {
				t.Fatalf("Equal(%d, %d) = %v, not symmetric", keys, runs, l)
			}
			if mn, mx := slices.Min(l), slices.Max(l); mx-mn > 1 {
				t.Fatalf("Equal(%d, %d) = %v, runs differ by more than 1", keys, runs, l)
			}
		}
	}
}

func TestSuggest(t *testing.T) {
	for _, b := range []Blade{Blade1_8, Blade3_16, Blade1_4} {
		for keys := 0; keys <= MaxKeys; keys++ {
			got := Suggest(keys, b)
			seen := map[int]bool{}
			for i, l := range got {
				if err := l.Validate(); err != nil {
					t.Errorf("Suggest(%d, %v)[%d] = %v invalid: %v", keys, b, i, l, err)
				}
				if short := l.ShortRuns(b); len(short) > 0 {
					t.Errorf("Suggest(%d, %v)[%d] = %v has short runs %v", keys, b, i, l, short)
				}
				if l.Keys() != keys {
					t.Errorf("Suggest(%d, %v)[%d] = %v spans %d keys", keys, b, i, l, l.Keys())
				}
				if len(l)%2 == 0 {
					t.Errorf("Suggest(%d, %v)[%d] = %v has an even run count", keys, b, i, l)
				}
				if seen[len(l)] {
					t.Errorf("Suggest(%d, %v) has duplicate %d-run layout", keys, b, len(l))
				}
				seen[len(l)] = true
				if i > 0 && len(l) > len(got[i-1]) {
					t.Errorf("Suggest(%d, %v) not ordered fine to coarse", keys, b)
				}
			}
		}
	}
}

func TestSuggestExamples(t *testing.T) {
	tests := []struct {
		keys     int
		b        Blade
		wantRuns []int
	}{
		{45, Blade1_8, []int{21, 15, 11, 7}},
		{6, Blade1_8, []int{3}},
		{5, Blade1_8, nil},
		{8, Blade1_4, nil},
		{9, Blade1_4, []int{3}},
		{90, Blade1_8, []int{45, 31, 23, 15, 13}},
	}
	for _, tt := range tests {
		var runs []int
		for _, l := range Suggest(tt.keys, tt.b) {
			runs = append(runs, len(l))
		}
		if !slices.Equal(runs, tt.wantRuns) {
			t.Errorf("Suggest(%d, %v) runs = %v, want %v", tt.keys, tt.b, runs, tt.wantRuns)
		}
	}
}
