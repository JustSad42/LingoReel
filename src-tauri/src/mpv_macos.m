#import <AppKit/AppKit.h>
#import <QuartzCore/QuartzCore.h>
#import <OpenGL/gl3.h>
#import <dlfcn.h>
#import <mpv/client.h>
#import <mpv/render_gl.h>
#import <stdio.h>

#define MPV_FUNCTIONS(X) \
    X(mpv_create) \
    X(mpv_initialize) \
    X(mpv_set_option_string) \
    X(mpv_terminate_destroy) \
    X(mpv_error_string) \
    X(mpv_render_context_create) \
    X(mpv_render_context_set_update_callback) \
    X(mpv_render_context_update) \
    X(mpv_render_context_render) \
    X(mpv_render_context_free)

struct MpvApi {
#define DECLARE(name) __typeof__(&name) name;
    MPV_FUNCTIONS(DECLARE)
#undef DECLARE
};

@interface LingoReelVideoLayer : CAOpenGLLayer {
@public
    void *_library;
    struct MpvApi _api;
    mpv_handle *_mpv;
    mpv_render_context *_render;
    CGLContextObj _context;
    CGLPixelFormatObj _format;
}
- (void)stop;
@end

static void *gl_proc(void *framework, const char *name) {
    return dlsym(framework, name);
}

static void request_display(void *opaque) {
    LingoReelVideoLayer *layer = (__bridge LingoReelVideoLayer *)opaque;
    // mpv invokes this callback on its own thread. Core Animation will draw
    // after control returns to the application run loop.
    dispatch_async(dispatch_get_main_queue(), ^{ [layer setNeedsDisplay]; });
}

@implementation LingoReelVideoLayer

- (CGLPixelFormatObj)copyCGLPixelFormatForDisplayMask:(uint32_t)mask {
    return CGLRetainPixelFormat(_format);
}

- (CGLContextObj)copyCGLContextForPixelFormat:(CGLPixelFormatObj)format {
    return CGLRetainContext(_context);
}

- (void)drawInCGLContext:(CGLContextObj)context
            pixelFormat:(CGLPixelFormatObj)format
           forLayerTime:(CFTimeInterval)time
            displayTime:(const CVTimeStamp *)timestamp {
    @synchronized (self) {
        if (!_render) return;
        GLint viewport[4], framebuffer;
        glGetIntegerv(GL_VIEWPORT, viewport);
        glGetIntegerv(GL_DRAW_FRAMEBUFFER_BINDING, &framebuffer);
        if (viewport[2] > 0 && viewport[3] > 0) {
            mpv_opengl_fbo fbo = {framebuffer, viewport[2], viewport[3], 0};
            int flip = 1;
            mpv_render_param params[] = {
                {MPV_RENDER_PARAM_OPENGL_FBO, &fbo},
                {MPV_RENDER_PARAM_FLIP_Y, &flip},
                {0}
            };
            _api.mpv_render_context_update(_render);
            _api.mpv_render_context_render(_render, params);
        }
        [super drawInCGLContext:context pixelFormat:format forLayerTime:time displayTime:timestamp];
    }
}

- (void)stop {
    mpv_render_context *render;
    @synchronized (self) {
        render = _render;
        _render = NULL;
    }
    if (render) {
        _api.mpv_render_context_set_update_callback(render, NULL, NULL);
        CGLLockContext(_context);
        CGLContextObj previous = CGLGetCurrentContext();
        CGLSetCurrentContext(_context);
        _api.mpv_render_context_free(render);
        CGLSetCurrentContext(previous);
        CGLUnlockContext(_context);
    }
    if (_mpv) {
        _api.mpv_terminate_destroy(_mpv);
        _mpv = NULL;
    }
}

- (void)dealloc {
    if (_context) CGLReleaseContext(_context);
    if (_format) CGLReleasePixelFormat(_format);
    if (_library) dlclose(_library);
}

@end

@interface LingoReelVideoView : NSView
@end

@implementation LingoReelVideoView
- (NSView *)hitTest:(NSPoint)point { return nil; }
- (BOOL)wantsUpdateLayer { return YES; }
- (void)viewDidChangeBackingProperties {
    [super viewDidChangeBackingProperties];
    self.layer.contentsScale = self.window.backingScaleFactor ?: 1.0;
    [self.layer setNeedsDisplay];
}
@end

static int configure_player(LingoReelVideoLayer *layer, const char *socket) {
    const char *options[][2] = {
        {"vo", "libmpv"}, {"input-ipc-server", socket}, {"config", "no"},
        {"idle", "yes"}, {"keep-open", "yes"}, {"osc", "no"}, {"osd-level", "0"},
        {"input-default-bindings", "no"}, {"sub-auto", "no"}, {"sid", "no"},
        {"sub-visibility", "no"}, {"hr-seek", "yes"}, {"cache", "yes"},
        {"demuxer-max-bytes", "256MiB"},
    };
    for (size_t i = 0; i < sizeof(options) / sizeof(options[0]); i++) {
        int status = layer->_api.mpv_set_option_string(layer->_mpv, options[i][0], options[i][1]);
        if (status < 0) return status;
    }
    return layer->_api.mpv_initialize(layer->_mpv);
}

void *lingoreel_player_open(void *webview, const char *library, const char *socket,
                            char *error, size_t error_len) {
    NSView *web = (__bridge NSView *)webview;
    if (!web.superview) {
        snprintf(error, error_len, "the webview has no parent view");
        return NULL;
    }

    LingoReelVideoLayer *layer = [LingoReelVideoLayer layer];
    layer->_library = dlopen(library, RTLD_LOCAL | RTLD_NOW);
    if (!layer->_library) {
        snprintf(error, error_len, "%s", dlerror());
        return NULL;
    }
#define LOAD(name) \
    layer->_api.name = (__typeof__(&name))dlsym(layer->_library, #name); \
    if (!layer->_api.name) { \
        snprintf(error, error_len, "libmpv is missing %s", #name); \
        return NULL; \
    }
    MPV_FUNCTIONS(LOAD)
#undef LOAD

    CGLPixelFormatAttribute attributes[] = {
        kCGLPFAOpenGLProfile, (CGLPixelFormatAttribute)kCGLOGLPVersion_3_2_Core,
        kCGLPFAColorSize, (CGLPixelFormatAttribute)24, 0
    };
    GLint count = 0;
    if (CGLChoosePixelFormat(attributes, &layer->_format, &count) != kCGLNoError ||
        !layer->_format ||
        CGLCreateContext(layer->_format, NULL, &layer->_context) != kCGLNoError) {
        snprintf(error, error_len, "could not create the OpenGL context");
        return NULL;
    }
    layer->_mpv = layer->_api.mpv_create();
    if (!layer->_mpv) {
        snprintf(error, error_len, "could not create the mpv instance");
        return NULL;
    }
    int status = configure_player(layer, socket);
    if (status >= 0) {
        CGLContextObj previous = CGLGetCurrentContext();
        CGLSetCurrentContext(layer->_context);
        mpv_opengl_init_params gl = {gl_proc, RTLD_DEFAULT};
        mpv_render_param params[] = {
            {MPV_RENDER_PARAM_API_TYPE, MPV_RENDER_API_TYPE_OPENGL},
            {MPV_RENDER_PARAM_OPENGL_INIT_PARAMS, &gl},
            {0}
        };
        status = layer->_api.mpv_render_context_create(&layer->_render, layer->_mpv, params);
        CGLSetCurrentContext(previous);
    }
    if (status < 0) {
        snprintf(error, error_len, "%s", layer->_api.mpv_error_string(status));
        [layer stop];
        return NULL;
    }

    LingoReelVideoView *view = [[LingoReelVideoView alloc] initWithFrame:web.frame];
    view.autoresizingMask = NSViewWidthSizable | NSViewHeightSizable;
    layer.opaque = YES;
    layer.contentsScale = web.window.backingScaleFactor ?: 1.0;
    layer.needsDisplayOnBoundsChange = YES;
    view.layer = layer;
    view.wantsLayer = YES;
    [web.superview addSubview:view positioned:NSWindowBelow relativeTo:web];
    layer->_api.mpv_render_context_set_update_callback(layer->_render, request_display,
                                                       (__bridge void *)layer);
    return (__bridge_retained void *)view;
}

void lingoreel_player_close(void *player) {
    LingoReelVideoView *view = (__bridge_transfer LingoReelVideoView *)player;
    void (^close_view)(void) = ^{
        LingoReelVideoLayer *layer = (LingoReelVideoLayer *)view.layer;
        [view removeFromSuperview];
        [layer stop];
    };
    if ([NSThread isMainThread]) close_view();
    else dispatch_async(dispatch_get_main_queue(), close_view);
}
