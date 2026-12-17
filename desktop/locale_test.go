package main

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestLocaleMiddleware(t *testing.T) {
	index := []byte("<html><head></head><body>Studio</body></html>")
	next := http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		w.WriteHeader(http.StatusNoContent)
	})
	handle := localeMiddleware(index, "zh_CN.UTF-8")(next)
	for _, path := range []string{"/", "/index.html"} {
		resp := httptest.NewRecorder()
		handle.ServeHTTP(resp, httptest.NewRequest(http.MethodGet, path, nil))
		if !strings.Contains(resp.Body.String(), `<meta name="studio-system-locale" content="zh_CN.UTF-8"></head>`) {
			t.Errorf("%s: missing OS locale in %s", path, resp.Body.String())
		}
	}
	for _, path := range []string{"/__af/__ping", "/assets/main.js"} {
		resp := httptest.NewRecorder()
		handle.ServeHTTP(resp, httptest.NewRequest(http.MethodGet, path, nil))
		if resp.Code != http.StatusNoContent {
			t.Errorf("%s: expected normal asset or proxy handling", path)
		}
	}
	resp := httptest.NewRecorder()
	localeMiddleware(index, "")(next).ServeHTTP(resp, httptest.NewRequest(http.MethodGet, "/", nil))
	if resp.Code != http.StatusNoContent {
		t.Error("missing system locale should leave the webview default intact")
	}
	resp = httptest.NewRecorder()
	localeMiddleware(index, `zh"><script>`)(next).ServeHTTP(resp, httptest.NewRequest(http.MethodGet, "/", nil))
	if strings.Contains(resp.Body.String(), "<script>") {
		t.Error("locale must be escaped as HTML attribute text")
	}
}
