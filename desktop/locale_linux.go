package main

/*
#cgo pkg-config: glib-2.0
#include <glib.h>

// Use GTK's language preference order (LANGUAGE, LC_ALL, LC_MESSAGES, LANG).
static const char *studio_locale(void) { return g_get_language_names()[0]; }
*/
import "C"

func systemLocale() string {
	return C.GoString(C.studio_locale())
}
