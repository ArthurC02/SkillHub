package dockerdrv_test

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/moby/moby/api/types/image"
	"github.com/moby/moby/client"

	"github.com/ArthurC02/skillhub/apps/sandbox/internal/dockerdrv"
	"github.com/ArthurC02/skillhub/apps/sandbox/internal/sandbox"
)

const (
	pinnedDigest = "sha256:1111111111111111111111111111111111111111111111111111111111111111"
	pinnedRef    = "ghcr.io/o/runtime:tag@" + pinnedDigest
	localImageID = "sha256:3333333333333333333333333333333333333333333333333333333333333333"
)

var errStopAtCreate = errors.New("stop at create")

type imageOnlyEngine struct {
	dockerdrv.Engine
	steps      *[]string
	inspected  image.InspectResponse
	inspectErr error
}

func (e imageOnlyEngine) ImageInspect(_ context.Context, ref string, _ ...client.ImageInspectOption) (client.ImageInspectResult, error) {
	*e.steps = append(*e.steps, "inspect "+ref)
	return client.ImageInspectResult{InspectResponse: e.inspected}, e.inspectErr
}

func (e imageOnlyEngine) ContainerCreate(_ context.Context, options client.ContainerCreateOptions) (client.ContainerCreateResult, error) {
	*e.steps = append(*e.steps, "create "+options.Config.Image)
	return client.ContainerCreateResult{}, errStopAtCreate
}

type recordedAdmission struct {
	steps *[]string
	err   error
}

func (a recordedAdmission) Admit(context.Context) error {
	*a.steps = append(*a.steps, "admit")
	return a.err
}

func startAdmitted(t *testing.T, engine imageOnlyEngine, admissionErr error) ([]string, error) {
	t.Helper()
	var steps []string
	d, err := dockerdrv.New(dockerdrv.Config{
		Image: pinnedRef, UID: 65532, GID: 65532,
		Admission: recordedAdmission{steps: &steps, err: admissionErr},
	})
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = d.Close() })
	engine.steps = &steps
	dockerdrv.WrapEngine(d, func(e dockerdrv.Engine) dockerdrv.Engine {
		engine.Engine = e
		return engine
	})
	err = d.Start(context.Background(), "id", sandbox.RunRequest{})
	return steps, err
}

func presentImage(repoDigests ...string) imageOnlyEngine {
	return imageOnlyEngine{inspected: image.InspectResponse{ID: localImageID, RepoDigests: repoDigests}}
}

func TestTheContainerIsCreatedFromTheAdmittedImagesID(t *testing.T) {
	steps, err := startAdmitted(t, presentImage("ghcr.io/o/runtime@"+pinnedDigest), nil)

	want := []string{"inspect " + pinnedRef, "admit", "create " + localImageID}
	if !slices.Equal(steps, want) || !errors.Is(err, errStopAtCreate) {
		t.Fatalf("steps = %q err = %v, want %q", steps, err, want)
	}
}

func TestNoContainerIsCreatedWithoutAdmissionAndImageIdentity(t *testing.T) {
	good := "ghcr.io/o/runtime@" + pinnedDigest
	unreadable := presentImage(good)
	unreadable.inspectErr = errors.New("no such image")
	noID := presentImage(good)
	noID.inspected.ID = ""
	for _, tc := range []struct {
		name         string
		engine       imageOnlyEngine
		admissionErr error
	}{
		{"admission refused", presentImage(good), errors.New("expired")},
		{"the image cannot be inspected", unreadable, nil},
		{"the image has no id", noID, nil},
		{"the local image is another digest", presentImage("ghcr.io/o/runtime@" + localImageID), nil},
		{"the local image has no registry digest", presentImage(), nil},
	} {
		t.Run(tc.name, func(t *testing.T) {
			steps, err := startAdmitted(t, tc.engine, tc.admissionErr)

			if !errors.Is(err, sandbox.ErrImageNotAdmitted) {
				t.Fatalf("Start = %v, want ErrImageNotAdmitted", err)
			}
			if slices.ContainsFunc(steps, func(s string) bool { return s == "create "+localImageID || s == "create "+pinnedRef }) {
				t.Fatalf("a container was created: %q", steps)
			}
		})
	}
}
