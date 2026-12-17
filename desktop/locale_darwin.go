package main

/*
#cgo LDFLAGS: -framework CoreFoundation
#include <CoreFoundation/CoreFoundation.h>

static void studio_locale(char *out, int size) {
	CFArrayRef languages = CFLocaleCopyPreferredLanguages();
	if (!languages) return;
	if (CFArrayGetCount(languages) > 0) {
		CFStringRef first = CFArrayGetValueAtIndex(languages, 0);
		if (!CFStringGetCString(first, out, size, kCFStringEncodingUTF8)) out[0] = 0;
	}
	CFRelease(languages);
}
*/
import "C"

func systemLocale() string {
	var tag [128]C.char
	C.studio_locale(&tag[0], C.int(len(tag)))
	return C.GoString(&tag[0])
}
