// HMP's own flat C API over libvgcode::Viewer (MIT OR Beerware, same as the rest of HMP; the libvgcode sources next to it are AGPL-3.0-or-later).
// Only vg-api.mjs talks to this file. Row layout of the staging buffer: see visual-viewers/cad-assets/gcode-processor.mjs (16 floats per vertex).
#include <emscripten.h>
#include <emscripten/html5.h>
#include <GLES3/gl3.h>
#include <vector>
#include <cstring>
#include <string>
#include "libvgcode/include/Viewer.hpp"
#include "libvgcode/include/GCodeInputData.hpp"
#include "libvgcode/include/PathVertex.hpp"
#include "libvgcode/include/ColorRange.hpp"
using namespace libvgcode;

static Viewer* V = nullptr;
static std::vector<float> stage;              // 16 floats per vertex, filled by JS straight from the processor rows
static std::vector<uint8_t> tools, cps;       // rgb triples
static std::string lasterr;
static float bg[4] = { 0.12f, 0.13f, 0.16f, 1.f };

extern "C" {
EMSCRIPTEN_KEEPALIVE const char* vg_error() { return lasterr.c_str(); }

// ctx = a handle made by emscripten's GL.registerContext() for a WebGL2 context the page created.
EMSCRIPTEN_KEEPALIVE int vg_init(int ctx) {
  if (emscripten_webgl_make_context_current((EMSCRIPTEN_WEBGL_CONTEXT_HANDLE)ctx) != 0) { lasterr = "context"; return 0; }
  try { V = new Viewer(); V->init(std::string("OpenGL ES 3.0 (WebGL 2.0)")); }
  catch (const std::exception& e) { lasterr = e.what(); delete V; V = nullptr; return 0; }
  return 1;
}
EMSCRIPTEN_KEEPALIVE void vg_destroy() {
  if (V) { try { V->shutdown(); } catch (...) {} delete V; V = nullptr; }
  std::vector<float>().swap(stage); std::vector<uint8_t>().swap(tools); std::vector<uint8_t>().swap(cps);
}
EMSCRIPTEN_KEEPALIVE float* vg_stage(size_t n) { std::vector<float>().swap(stage); stage.resize(n * 16); return stage.data(); }
EMSCRIPTEN_KEEPALIVE void vg_stage_free() { std::vector<float>().swap(stage); }
EMSCRIPTEN_KEEPALIVE uint8_t* vg_rgb(int which, size_t n) { auto& v = which ? cps : tools; v.assign(n * 3, 0); return v.data(); }

EMSCRIPTEN_KEEPALIVE int vg_load(size_t n, int spiral) {
  try {
    GCodeInputData d; d.spiral_vase_mode = spiral != 0; d.vertices.reserve(n + n / 8 + 4);
    const uint32_t* u = (const uint32_t*)stage.data();
    auto make = [&](size_t i, const float* pos, bool phantom) {
      const float* f = &stage[i * 16]; const uint32_t* q = &u[i * 16]; PathVertex p;
      p.position = { pos[0], pos[1], pos[2] }; p.height = f[3]; p.width = f[4]; p.feedrate = f[5]; p.actual_feedrate = f[6];
      p.mm3_per_mm = f[7]; p.fan_speed = f[8]; p.temperature = f[9];
      p.role = (EGCodeExtrusionRole)(q[11] & 255); p.type = (EMoveType)((q[11] >> 8) & 255); p.extruder_id = (q[11] >> 16) & 255; p.color_id = (q[11] >> 24) & 255;
      p.gcode_id = q[12]; p.layer_id = q[13]; p.times = phantom ? std::array<float, 2>{ 0.f, 0.f } : std::array<float, 2>{ f[14], f[15] };
      d.vertices.push_back(p);
    };
    for (size_t i = 0; i < n; i++) {
      const float* f = &stage[i * 16]; const uint32_t* q = &u[i * 16];
      const EMoveType t = (EMoveType)((q[11] >> 8) & 255);
      if (t == EMoveType::Noop || t == EMoveType::Travel || t == EMoveType::Wipe || t == EMoveType::Extrude) {
        // libvgcode draws the line vertex[i] -> vertex[i+1] only when both have the same type and role, so every path needs a leading 'phantom'
        // vertex (this row's attributes at the previous position, zero time), exactly like PrusaSlicer's own converter (LibVGCodeWrapper.cpp).
        const uint32_t* pq = i ? &u[(i - 1) * 16] : q;
        if (d.vertices.empty() || ((pq[11] ^ q[11]) & 0xffff) != 0) make(i, i ? &stage[(i - 1) * 16] : f, true);
      }
      make(i, f, false);
    }
    std::vector<float>().swap(stage); // the rows are in the viewer now
    for (size_t i = 0; i + 2 < tools.size(); i += 3) d.tools_colors.push_back({ tools[i], tools[i + 1], tools[i + 2] });
    for (size_t i = 0; i + 2 < cps.size(); i += 3) d.color_print_colors.push_back({ cps[i], cps[i + 1], cps[i + 2] });
    V->load(std::move(d));
  } catch (const std::exception& e) { lasterr = e.what(); return 0; }
  return 1;
}
EMSCRIPTEN_KEEPALIVE void vg_view_type(int t) { V->set_view_type((EViewType)t); }
EMSCRIPTEN_KEEPALIVE void vg_layers(size_t a, size_t b) { V->set_layers_view_range(a, b); }
EMSCRIPTEN_KEEPALIVE size_t vg_layers_get(int i) { return V->get_layers_view_range()[i]; }
EMSCRIPTEN_KEEPALIVE void vg_visible(size_t a, size_t b) { V->set_view_visible_range(a, b); }
EMSCRIPTEN_KEEPALIVE size_t vg_view_range(int which, int i) { const Interval& r = which == 0 ? V->get_view_full_range() : which == 1 ? V->get_view_enabled_range() : V->get_view_visible_range(); return r[i]; }
// libvgcode clamps the visible move range inside the enabled one but never widens it again when a role is shown (its options toggle does); do it here.
EMSCRIPTEN_KEEPALIVE void vg_role_visible(int r, int on) {
  if (V->is_extrusion_role_visible((EGCodeExtrusionRole)r) == (on != 0)) return;
  const Interval oe = V->get_view_enabled_range(), ov = V->get_view_visible_range();
  V->toggle_extrusion_role_visibility((EGCodeExtrusionRole)r);
  if (oe == ov) { const Interval ne = V->get_view_enabled_range(); V->set_view_visible_range(ne[0], ne[1]); }
}
EMSCRIPTEN_KEEPALIVE int vg_role_is_visible(int r) { return V->is_extrusion_role_visible((EGCodeExtrusionRole)r) ? 1 : 0; }
EMSCRIPTEN_KEEPALIVE void vg_option_visible(int r, int on) { if (V->is_option_visible((EOptionType)r) != (on != 0)) V->toggle_option_visibility((EOptionType)r); }
EMSCRIPTEN_KEEPALIVE int vg_option_is_visible(int r) { return V->is_option_visible((EOptionType)r) ? 1 : 0; }
EMSCRIPTEN_KEEPALIVE void vg_role_color(int r, int R, int G, int B) { V->set_extrusion_role_color((EGCodeExtrusionRole)r, { (uint8_t)R, (uint8_t)G, (uint8_t)B }); }
EMSCRIPTEN_KEEPALIVE void vg_role_color_get(int r, uint8_t* o) { const Color& c = V->get_extrusion_role_color((EGCodeExtrusionRole)r); o[0] = c[0]; o[1] = c[1]; o[2] = c[2]; }
EMSCRIPTEN_KEEPALIVE void vg_option_color(int r, int R, int G, int B) { V->set_option_color((EOptionType)r, { (uint8_t)R, (uint8_t)G, (uint8_t)B }); }
EMSCRIPTEN_KEEPALIVE void vg_option_color_get(int r, uint8_t* o) { const Color& c = V->get_option_color((EOptionType)r); o[0] = c[0]; o[1] = c[1]; o[2] = c[2]; }
EMSCRIPTEN_KEEPALIVE void vg_reset_colors() { V->reset_default_extrusion_roles_colors(); V->reset_default_options_colors(); }
EMSCRIPTEN_KEEPALIVE void vg_radii(float travels, float wipes) { V->set_travels_radius(travels); V->set_wipes_radius(wipes); }
EMSCRIPTEN_KEEPALIVE void vg_top_layer_only(int on) { if (V->is_top_layer_only_view_range() != (on != 0)) V->toggle_top_layer_only_view_range(); }
EMSCRIPTEN_KEEPALIVE void vg_time_mode(int m) { V->set_time_mode((ETimeMode)m); }
EMSCRIPTEN_KEEPALIVE void vg_background(float r, float g, float b, float a) { bg[0] = r; bg[1] = g; bg[2] = b; bg[3] = a; }
EMSCRIPTEN_KEEPALIVE void vg_render(const float* view, const float* proj, int w, int h) {
  glViewport(0, 0, w, h); glClearColor(bg[0], bg[1], bg[2], bg[3]); glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT); glEnable(GL_DEPTH_TEST);
  if (!V || V->get_vertices_count() == 0) return;
  Mat4x4 v, p; memcpy(v.data(), view, 64); memcpy(p.data(), proj, 64); V->render(v, p);
}
EMSCRIPTEN_KEEPALIVE size_t vg_layers_count() { return V->get_layers_count(); }
EMSCRIPTEN_KEEPALIVE size_t vg_vertices_count() { return V->get_vertices_count(); }
EMSCRIPTEN_KEEPALIVE float vg_est_time() { return V->get_estimated_time(); }
EMSCRIPTEN_KEEPALIVE float vg_est_time_at(size_t id) { return V->get_estimated_time_at(id); }
EMSCRIPTEN_KEEPALIVE float vg_role_time(int r) { return V->get_extrusion_role_estimated_time((EGCodeExtrusionRole)r); }
EMSCRIPTEN_KEEPALIVE float vg_travels_time() { return V->get_travels_estimated_time(); }
EMSCRIPTEN_KEEPALIVE float vg_layer_z(size_t i) { return V->get_layer_z(i); }
// fills out[0..layers) with the estimated time of every layer
EMSCRIPTEN_KEEPALIVE void vg_layer_times(float* out, size_t n) { std::vector<float> t = V->get_layers_estimated_times(); for (size_t i = 0; i < n; i++) out[i] = i < t.size() ? t[i] : 0.f; }
// out: [min, max, isLog, paletteCount] then paletteCount rgb triples (floats 0..255); returns paletteCount
EMSCRIPTEN_KEEPALIVE int vg_color_range(int type, float* out) {
  const ColorRange& r = V->get_color_range((EViewType)type); const auto& m = r.get_range(); const Palette& p = r.get_palette();
  out[0] = m[0]; out[1] = m[1]; out[2] = r.get_type() == EColorRangeType::Logarithmic ? 1.f : 0.f; out[3] = (float)p.size();
  for (size_t i = 0; i < p.size() && i < 32; i++) { out[4 + i * 3] = p[i][0]; out[5 + i * 3] = p[i][1]; out[6 + i * 3] = p[i][2]; }
  return (int)p.size();
}
// out (15 floats): x y z height width feed fan temp role type tool line layer time(move seconds) colorId
EMSCRIPTEN_KEEPALIVE void vg_vertex_at(size_t id, float* o) {
  const PathVertex& p = V->get_vertex_at(id);
  o[0] = p.position[0]; o[1] = p.position[1]; o[2] = p.position[2]; o[3] = p.height; o[4] = p.width; o[5] = p.feedrate; o[6] = p.fan_speed; o[7] = p.temperature;
  o[8] = (float)p.role; o[9] = (float)p.type; o[10] = (float)p.extruder_id; o[11] = (float)p.gcode_id; o[12] = (float)p.layer_id; o[13] = p.times[0]; o[14] = (float)p.color_id;
}
EMSCRIPTEN_KEEPALIVE size_t vg_cpu_mem() { return V ? V->get_used_cpu_memory() : 0; }
EMSCRIPTEN_KEEPALIVE size_t vg_gpu_mem() { return V ? V->get_used_gpu_memory() : 0; }
}
