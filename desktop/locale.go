package main

import (
	"bytes"
	"html"
	"net/http"
)

// Supply the OS display language with the entry page so the UI can choose
// its catalogue before first paint, even when the webview defaults to English.
func localeMiddleware(index []byte, locale string) func(http.Handler) http.Handler {
	return func(next http.Handler) http.Handler {
		meta := ""
		if locale != "" {
			meta = `<meta name="studio-system-locale" content="` + html.EscapeString(locale) + `">`
		}
		if distribution == "portable" {
			meta += `<meta name="studio-portable">`
		}
		if meta == "" {
			return next
		}
		page := bytes.Replace(index, []byte("</head>"), []byte(meta+"</head>"), 1)
		return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
			if r.Method == http.MethodGet && (r.URL.Path == "/" || r.URL.Path == "/index.html" || r.URL.Path == "") {
				w.Header().Set("Content-Type", "text/html; charset=utf-8")
				_, _ = w.Write(page)
				return
			}
			next.ServeHTTP(w, r)
		})
	}
}
