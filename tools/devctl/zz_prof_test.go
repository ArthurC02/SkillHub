package main

import (
	"os"
	"testing"
)

func TestZZOne(t *testing.T) {
	root, _ := findRepoRoot()
	for _, c := range documentCheckers() {
		if c.name == os.Getenv("ZZ_CHECKER") {
			c.check(root)
		}
	}
}
