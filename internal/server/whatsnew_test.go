package server

import (
	"os/exec"
	"path/filepath"
	"strings"
	"testing"
)

// The release stops while "What's new" still tells of the last version.
func TestAReleaseNeedsItsOwnWhatsNew(t *testing.T) {
	script, err := filepath.Abs("../../scripts/check-whatsnew.sh")
	if err != nil {
		t.Fatal(err)
	}
	dir := t.TempDir()
	sh := func(line string) (string, error) {
		cmd := exec.Command("bash", "-ec", line)
		cmd.Dir = dir
		out, err := cmd.CombinedOutput()
		return string(out), err
	}
	must := func(line string) {
		t.Helper()
		if out, err := sh(line); err != nil {
			t.Fatalf("%s: %v\n%s", line, err, out)
		}
	}
	commit := "git add -A && git -c user.name=t -c user.email=t@example.com -c commit.gpgsign=false commit -qm x"
	must("git init -q && mkdir -p internal/server && echo one > internal/server/whatsnew.go && " + commit)
	check := "bash '" + script + "' v0.2.0"
	must(check) // the first release of all
	must("git tag v0.1.0 && echo code > main.go && " + commit)
	if out, err := sh(check); err == nil || !strings.Contains(out, "v0.1.0") {
		t.Errorf("a release with the old lines went through: %v %s", err, out)
	}
	must("echo two > internal/server/whatsnew.go && " + commit)
	must(check)
	must("git tag v0.2.0")
	must(check) // started by pushing the tag
}
