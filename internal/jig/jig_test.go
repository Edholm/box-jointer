package jig

import (
	"errors"
	"math"
	"slices"
	"testing"
)

func TestKeyPitch(t *testing.T) {
	if got := KeysToMM(AdjustableKeys); math.Abs(got-207.12) > 1e-9 {
		t.Errorf("KeysToMM(%d) = %v, want 207.12", AdjustableKeys, got)
	}
}

func TestBladeMinRun(t *testing.T) {
	tests := []struct {
		b    Blade
		want int
	}{
		{Blade1_8, 2},
		{Blade3_16, 2},
		{Blade1_4, 3},
	}
	for _, tt := range tests {
		if got := tt.b.MinRun(); got != tt.want {
			t.Errorf("%v.MinRun() = %d, want %d", tt.b, got, tt.want)
		}
	}
}

func TestParseBlade(t *testing.T) {
	for _, b := range Blades {
		got, err := ParseBlade(b.ID())
		if err != nil || got != b {
			t.Errorf("ParseBlade(%q) = %v, %v; want %v", b.ID(), got, err, b)
		}
	}
	for _, id := range []string{"", "1/8", "2-8"} {
		if _, err := ParseBlade(id); err == nil {
			t.Errorf("ParseBlade(%q) succeeded, want error", id)
		}
	}
}

func TestValidate(t *testing.T) {
	tests := []struct {
		name    string
		l       Layout
		b       Blade
		wantErr error
		runIdx  int
	}{
		{"ok", Layout{3, 2, 3}, Blade1_8, nil, 0},
		{"minimum two runs", Layout{2, 2}, Blade1_8, nil, 0},
		{"full template", Layout{21, 21, 21}, Blade1_8, nil, 0},
		{"one run", Layout{5}, Blade1_8, ErrTooFewRuns, 0},
		{"empty", nil, Blade1_8, ErrTooFewRuns, 0},
		{"too wide", Layout{32, 32}, Blade1_8, ErrTooWide, 0},
		{"first run short", Layout{1, 2}, Blade1_8, ErrRunTooShort, 0},
		{"quarter blade needs three", Layout{3, 2, 3}, Blade1_4, ErrRunTooShort, 1},
		{"quarter blade ok", Layout{3, 3, 3}, Blade1_4, nil, 0},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			err := tt.l.Validate(tt.b)
			if !errors.Is(err, tt.wantErr) {
				t.Fatalf("Validate() = %v, want %v", err, tt.wantErr)
			}
			var re *RunError
			if errors.As(err, &re) && re.Index != tt.runIdx {
				t.Errorf("RunError.Index = %d, want %d", re.Index, tt.runIdx)
			}
		})
	}
}

func TestTemplate(t *testing.T) {
	// Key 0 (fixed) + keys 1-2 Toward, keys 3-4 Away, keys 5-7 Toward.
	got := Layout{3, 2, 3}.Template()
	want := map[int]Orientation{1: Toward, 2: Toward, 3: Away, 4: Away, 5: Toward, 6: Toward, 7: Toward}
	for key, o := range want {
		if got[key-1] != o {
			t.Errorf("key %d = %v, want %v", key, got[key-1], o)
		}
	}
	for key := 8; key <= AdjustableKeys; key++ {
		if got[key-1] != Toward {
			t.Errorf("unused key %d = %v, want toward", key, got[key-1])
		}
	}
}

func TestTemplateFullWidth(t *testing.T) {
	got := Layout{21, 21, 21}.Template()
	if got[19] != Toward || got[20] != Away || got[40] != Away || got[41] != Toward || got[61] != Toward {
		t.Errorf("unexpected template %v", got)
	}
}

func TestBoard(t *testing.T) {
	l := Layout{3, 2, 3}
	a, b := l.Board(Toward), l.Board(Away)
	wantA := []Segment{{3, true}, {2, false}, {3, true}}
	wantB := []Segment{{3, false}, {2, true}, {3, false}}
	if !slices.Equal(a, wantA) {
		t.Errorf("board A = %v, want %v", a, wantA)
	}
	if !slices.Equal(b, wantB) {
		t.Errorf("board B = %v, want %v", b, wantB)
	}
}

func TestMMToKeys(t *testing.T) {
	tests := []struct {
		mm   float64
		want int
	}{
		{0, 0},
		{KeyPitchMM, 1},
		{150, 45},
		{207.12, 62},
		{100, 30},
	}
	for _, tt := range tests {
		if got := MMToKeys(tt.mm); got != tt.want {
			t.Errorf("MMToKeys(%v) = %d, want %d", tt.mm, got, tt.want)
		}
	}
}

func TestIsAligned(t *testing.T) {
	tests := []struct {
		mm   float64
		want bool
	}{
		{KeysToMM(45), true},
		{KeysToMM(45) + 0.2, true},
		{KeysToMM(45) - 0.2, true},
		{KeysToMM(45) + 0.3, false},
		{150, false},
	}
	for _, tt := range tests {
		if got := IsAligned(tt.mm); got != tt.want {
			t.Errorf("IsAligned(%v) = %v, want %v", tt.mm, got, tt.want)
		}
	}
}

func TestParseLayout(t *testing.T) {
	tests := []struct {
		in      string
		want    Layout
		wantErr bool
	}{
		{"5.4.4", Layout{5, 4, 4}, false},
		{"63", Layout{63}, false},
		{"21.21.21", Layout{21, 21, 21}, false},
		{"", nil, true},
		{"5..4", nil, true},
		{"5.0.4", nil, true},
		{"5.-1", nil, true},
		{"a.b", nil, true},
		{"32.32", nil, true},
	}
	for _, tt := range tests {
		got, err := ParseLayout(tt.in)
		if (err != nil) != tt.wantErr || !slices.Equal(got, tt.want) {
			t.Errorf("ParseLayout(%q) = %v, %v; want %v, err=%v", tt.in, got, err, tt.want, tt.wantErr)
		}
		if err == nil && got.String() != tt.in {
			t.Errorf("String() = %q, want %q", got.String(), tt.in)
		}
	}
}
