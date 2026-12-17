package main

import (
	"bytes"
	"context"
	"crypto/rand"
	"fmt"
	"io"
	"net/http"
	"strings"
	"sync"
	"sync/atomic"
	"time"
)

// Wails v2's Windows response writer buffers until Finish. Keep one authenticated
// SSE request in Go and let the webview pull bounded chunks using a private
// handle. No listener, credentials in URLs, or repeated history replay.
type streamBridge struct {
	active sync.Map // random handle -> *desktopStream
}

const streamHeader = "X-Studio-Stream"

type desktopStream struct {
	done    <-chan struct{}
	cancel  context.CancelFunc
	expiry  *time.Timer
	parts   chan streamPart
	reading atomic.Bool
}

type streamPart struct {
	data []byte
	err  error
}

func (b *streamBridge) open(w http.ResponseWriter, req *http.Request, transport *http.Transport, tg target) {
	// The handshake ends before the stream does. Bound both the wait for
	// headers and the lifetime of a stream abandoned by a reload or crash.
	ctx, cancel := context.WithCancel(context.WithoutCancel(req.Context()))
	expiry := time.AfterFunc(time.Minute, cancel)
	res, err := transport.RoundTrip(req.WithContext(ctx))
	if err != nil {
		expiry.Stop()
		cancel()
		refuse(w, http.StatusBadGateway, fmt.Sprintf("cannot reach %s: %s", tg.display, explain(err, tg.kind)))
		return
	}
	if res.StatusCode != http.StatusOK || !strings.HasPrefix(res.Header.Get("Content-Type"), "text/event-stream") {
		defer expiry.Stop()
		defer cancel()
		forwardResponse(w, res)
		return
	}

	id := rand.Text()
	s := &desktopStream{done: ctx.Done(), cancel: cancel, expiry: expiry, parts: make(chan streamPart)}
	b.active.Store(id, s)
	go func() {
		defer b.active.Delete(id)
		defer expiry.Stop()
		defer cancel()
		defer res.Body.Close()
		buf := make([]byte, 32*1024)
		for {
			n, err := res.Body.Read(buf)
			// Deliver any final bytes before reporting EOF. An unbuffered
			// channel applies backpressure even when the window is hidden.
			if n > 0 {
				select {
				case s.parts <- streamPart{data: bytes.Clone(buf[:n])}:
				case <-ctx.Done():
					return
				}
			}
			if err != nil {
				select {
				case s.parts <- streamPart{err: err}:
				case <-ctx.Done():
				}
				return
			}
		}
	}()
	w.Header().Set(streamHeader, id)
	w.Header().Set("Cache-Control", "no-store")
	w.WriteHeader(http.StatusOK)
}

func (b *streamBridge) serve(w http.ResponseWriter, r *http.Request) {
	v, ok := b.active.Load(r.Header.Get(streamHeader))
	if !ok {
		refuse(w, http.StatusGone, "stream closed")
		return
	}
	s := v.(*desktopStream)
	if r.Method == http.MethodDelete {
		s.cancel()
		w.WriteHeader(http.StatusNoContent)
		return
	}
	if r.Method != http.MethodGet {
		refuse(w, http.StatusMethodNotAllowed, "expected GET or DELETE")
		return
	}
	if !s.reading.CompareAndSwap(false, true) {
		refuse(w, http.StatusConflict, "stream read already in progress")
		return
	}
	defer s.reading.Store(false)
	s.expiry.Reset(time.Minute)
	w.Header().Set("Cache-Control", "no-store")
	w.Header().Set("Content-Type", "application/octet-stream")
	select {
	case part := <-s.parts:
		switch part.err {
		case nil:
			_, _ = w.Write(part.data)
		case io.EOF:
			w.WriteHeader(http.StatusNoContent)
		default:
			refuse(w, http.StatusBadGateway, "runtime stream interrupted")
		}
	case <-time.After(10 * time.Second):
		// An empty 200 keeps an idle stream alive without inserting bytes.
		w.WriteHeader(http.StatusOK)
	case <-s.done:
		w.WriteHeader(http.StatusNoContent)
	case <-r.Context().Done():
		s.cancel()
	}
}

func (b *streamBridge) shutdown() {
	b.active.Range(func(_, v any) bool {
		v.(*desktopStream).cancel()
		return true
	})
}
