/*
 * linux-paste: Lightweight self-contained X11/XTest paste helper for Vox Scribe.
 *
 * Dynamically loads libX11.so.6 and libXtst.so.6 at runtime via dlopen so it
 * builds with only standard glibc headers (no libx11-dev/libxtst-dev needed)
 * and runs on any Linux X11 or XWayland desktop, including inside Snaps.
 *
 * Usage:
 *   linux-paste                 Auto-detect focused window (Ctrl+Shift+V for terminals, Ctrl+V otherwise)
 *   linux-paste --ctrl-v        Force Ctrl+V
 *   linux-paste --ctrl-shift-v  Force Ctrl+Shift+V
 *   linux-paste --check         Verify X11 display and XTest extension are available
 */

#include <ctype.h>
#include <dlfcn.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>
#include <unistd.h>

typedef void Display;
typedef unsigned long Window;
typedef unsigned long KeySym;
typedef unsigned char KeyCode;
typedef int Bool;
typedef int Status;

typedef struct {
    char *res_name;
    char *res_class;
} XClassHint;

/* Standard X11 keysyms */
#define XK_Shift_L   0xffe1UL
#define XK_Shift_R   0xffe2UL
#define XK_Control_L 0xffe3UL
#define XK_Control_R 0xffe4UL
#define XK_Alt_L     0xffe9UL
#define XK_Alt_R     0xffeaUL
#define XK_Super_L   0xffebUL
#define XK_Super_R   0xffecUL
#define XK_v         0x0076UL

typedef Display *(*fn_XOpenDisplay)(const char *);
typedef int (*fn_XCloseDisplay)(Display *);
typedef KeyCode (*fn_XKeysymToKeycode)(Display *, KeySym);
typedef int (*fn_XQueryKeymap)(Display *, char[32]);
typedef int (*fn_XFlush)(Display *);
typedef int (*fn_XSync)(Display *, Bool);
typedef int (*fn_XGetInputFocus)(Display *, Window *, int *);
typedef Status (*fn_XGetClassHint)(Display *, Window, XClassHint *);
typedef Status (*fn_XQueryTree)(Display *, Window, Window *, Window *, Window **, unsigned int *);
typedef int (*fn_XFree)(void *);
typedef Bool (*fn_XTestQueryExtension)(Display *, int *, int *, int *, int *);
typedef int (*fn_XTestFakeKeyEvent)(Display *, unsigned int, Bool, unsigned long);

static int str_contains_ci(const char *haystack, const char *needle) {
    if (!haystack || !needle || !*needle) return 0;
    size_t nlen = strlen(needle);
    for (const char *p = haystack; *p; p++) {
        size_t i = 0;
        while (i < nlen && p[i] && tolower((unsigned char)p[i]) == tolower((unsigned char)needle[i])) {
            i++;
        }
        if (i == nlen) return 1;
    }
    return 0;
}

static int is_terminal_class(const char *name) {
    if (!name || !*name) return 0;
    static const char *terminals[] = {
        "terminal", "konsole", "kitty", "alacritty", "xterm", "uxterm",
        "urxvt", "rxvt", "tilix", "terminator", "wezterm", "foot",
        "guake", "tilda", "sakura", "qterminal", "ptyxis", "ghostty",
        "contour", "cool-retro-term", "st-256color", "tabby", "warp",
        "rio", "blackbox", NULL
    };
    for (int i = 0; terminals[i] != NULL; i++) {
        if (str_contains_ci(name, terminals[i])) {
            return 1;
        }
    }
    if (strcmp(name, "st") == 0 || strcmp(name, "St") == 0) {
        return 1;
    }
    return 0;
}

static int focused_window_is_terminal(
    Display *dpy,
    fn_XGetInputFocus pXGetInputFocus,
    fn_XGetClassHint pXGetClassHint,
    fn_XQueryTree pXQueryTree,
    fn_XFree pXFree
) {
    if (!pXGetInputFocus || !pXGetClassHint || !pXQueryTree || !pXFree) {
        return 0;
    }

    Window focused = 0;
    int revert_to = 0;
    pXGetInputFocus(dpy, &focused, &revert_to);
    if (focused <= 1) {
        return 0;
    }

    Window current = focused;
    for (int depth = 0; depth < 12 && current > 1; depth++) {
        XClassHint hint;
        hint.res_name = NULL;
        hint.res_class = NULL;
        if (pXGetClassHint(dpy, current, &hint)) {
            int match = is_terminal_class(hint.res_name) || is_terminal_class(hint.res_class);
            if (hint.res_name) pXFree(hint.res_name);
            if (hint.res_class) pXFree(hint.res_class);
            if (match) return 1;
            return 0;
        }

        Window root = 0, parent = 0;
        Window *children = NULL;
        unsigned int nchildren = 0;
        if (!pXQueryTree(dpy, current, &root, &parent, &children, &nchildren)) {
            break;
        }
        if (children) pXFree(children);
        if (parent == 0 || parent == root || parent == current) {
            break;
        }
        current = parent;
    }

    return 0;
}

static void release_held_modifiers(
    Display *dpy,
    fn_XKeysymToKeycode pXKeysymToKeycode,
    fn_XQueryKeymap pXQueryKeymap,
    fn_XTestFakeKeyEvent pXTestFakeKeyEvent
) {
    static const KeySym mods[] = {
        XK_Shift_L, XK_Shift_R,
        XK_Control_L, XK_Control_R,
        XK_Alt_L, XK_Alt_R,
        XK_Super_L, XK_Super_R
    };

    char keymap[32];
    memset(keymap, 0, sizeof(keymap));
    if (pXQueryKeymap) {
        pXQueryKeymap(dpy, keymap);
    }

    for (size_t i = 0; i < sizeof(mods) / sizeof(mods[0]); i++) {
        KeyCode kc = pXKeysymToKeycode(dpy, mods[i]);
        if (kc > 0) {
            int is_down = (keymap[kc >> 3] & (1 << (kc & 7))) != 0;
            if (is_down) {
                pXTestFakeKeyEvent(dpy, kc, 0, 0);
            }
        }
    }
}

int main(int argc, char **argv) {
    int mode = 0; /* 0 = auto, 1 = force ctrl+v, 2 = force ctrl+shift+v, 3 = check */
    if (argc > 1) {
        if (strcmp(argv[1], "--ctrl-v") == 0) {
            mode = 1;
        } else if (strcmp(argv[1], "--ctrl-shift-v") == 0) {
            mode = 2;
        } else if (strcmp(argv[1], "--check") == 0) {
            mode = 3;
        }
    }

    void *libX11 = dlopen("libX11.so.6", RTLD_LAZY);
    if (!libX11) {
        libX11 = dlopen("libX11.so", RTLD_LAZY);
    }
    if (!libX11) {
        fprintf(stderr, "linux-paste: failed to load libX11: %s\n", dlerror());
        return 2;
    }

    void *libXtst = dlopen("libXtst.so.6", RTLD_LAZY);
    if (!libXtst) {
        libXtst = dlopen("libXtst.so", RTLD_LAZY);
    }
    if (!libXtst) {
        fprintf(stderr, "linux-paste: failed to load libXtst: %s\n", dlerror());
        dlclose(libX11);
        return 3;
    }

    fn_XOpenDisplay pXOpenDisplay = (fn_XOpenDisplay)dlsym(libX11, "XOpenDisplay");
    fn_XCloseDisplay pXCloseDisplay = (fn_XCloseDisplay)dlsym(libX11, "XCloseDisplay");
    fn_XKeysymToKeycode pXKeysymToKeycode = (fn_XKeysymToKeycode)dlsym(libX11, "XKeysymToKeycode");
    fn_XQueryKeymap pXQueryKeymap = (fn_XQueryKeymap)dlsym(libX11, "XQueryKeymap");
    fn_XFlush pXFlush = (fn_XFlush)dlsym(libX11, "XFlush");
    fn_XSync pXSync = (fn_XSync)dlsym(libX11, "XSync");
    fn_XGetInputFocus pXGetInputFocus = (fn_XGetInputFocus)dlsym(libX11, "XGetInputFocus");
    fn_XGetClassHint pXGetClassHint = (fn_XGetClassHint)dlsym(libX11, "XGetClassHint");
    fn_XQueryTree pXQueryTree = (fn_XQueryTree)dlsym(libX11, "XQueryTree");
    fn_XFree pXFree = (fn_XFree)dlsym(libX11, "XFree");
    fn_XTestQueryExtension pXTestQueryExtension = (fn_XTestQueryExtension)dlsym(libXtst, "XTestQueryExtension");
    fn_XTestFakeKeyEvent pXTestFakeKeyEvent = (fn_XTestFakeKeyEvent)dlsym(libXtst, "XTestFakeKeyEvent");

    if (!pXOpenDisplay || !pXCloseDisplay || !pXKeysymToKeycode || !pXFlush || !pXTestFakeKeyEvent) {
        fprintf(stderr, "linux-paste: missing required X11/XTest symbols\n");
        dlclose(libXtst);
        dlclose(libX11);
        return 4;
    }

    Display *dpy = pXOpenDisplay(NULL);
    if (!dpy) {
        fprintf(stderr, "linux-paste: unable to open X11 display\n");
        dlclose(libXtst);
        dlclose(libX11);
        return 5;
    }

    if (pXTestQueryExtension) {
        int ev = 0, err = 0, maj = 0, min = 0;
        if (!pXTestQueryExtension(dpy, &ev, &err, &maj, &min)) {
            fprintf(stderr, "linux-paste: XTest extension not supported by X server\n");
            pXCloseDisplay(dpy);
            dlclose(libXtst);
            dlclose(libX11);
            return 6;
        }
    }

    if (mode == 3) {
        pXCloseDisplay(dpy);
        dlclose(libXtst);
        dlclose(libX11);
        return 0;
    }

    int use_shift = 0;
    if (mode == 2) {
        use_shift = 1;
    } else if (mode == 0) {
        use_shift = focused_window_is_terminal(dpy, pXGetInputFocus, pXGetClassHint, pXQueryTree, pXFree);
    }

    KeyCode kc_ctrl = pXKeysymToKeycode(dpy, XK_Control_L);
    KeyCode kc_shift = pXKeysymToKeycode(dpy, XK_Shift_L);
    KeyCode kc_v = pXKeysymToKeycode(dpy, XK_v);

    if (kc_ctrl == 0 || kc_v == 0 || (use_shift && kc_shift == 0)) {
        fprintf(stderr, "linux-paste: could not map paste keycodes\n");
        pXCloseDisplay(dpy);
        dlclose(libXtst);
        dlclose(libX11);
        return 7;
    }

    release_held_modifiers(dpy, pXKeysymToKeycode, pXQueryKeymap, pXTestFakeKeyEvent);
    pXFlush(dpy);
    usleep(15000);

    pXTestFakeKeyEvent(dpy, kc_ctrl, 1, 0);
    if (use_shift) {
        pXTestFakeKeyEvent(dpy, kc_shift, 1, 0);
    }
    pXTestFakeKeyEvent(dpy, kc_v, 1, 0);
    pXFlush(dpy);
    usleep(20000);

    pXTestFakeKeyEvent(dpy, kc_v, 0, 0);
    if (use_shift) {
        pXTestFakeKeyEvent(dpy, kc_shift, 0, 0);
    }
    pXTestFakeKeyEvent(dpy, kc_ctrl, 0, 0);

    if (pXSync) {
        pXSync(dpy, 0);
    } else {
        pXFlush(dpy);
    }

    pXCloseDisplay(dpy);
    dlclose(libXtst);
    dlclose(libX11);
    return 0;
}
