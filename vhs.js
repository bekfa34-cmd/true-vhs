/* True VHS renderer.

   Everything happens in "tape space": a small frame whose x runs along the
   scanline and y across lines, always lined up with the world (gravity), not
   the screen. That is why the streaks turn with the phone.

   camera ─src─▶ tape RGB (low res, per-line timing jitter, OSD burned in)
          ─vhs─▶ YIQ: soft luma + sharpening ring, narrow smeared chroma,
                 mixed with the last frame (lag / trails)   [ping-pong]
          ─bloom▶ wide, line-stretched glow of the highlights
          ─out──▶ canvas: streaky luma/chroma noise, tone, tint            */

const HEAD = `#version 300 es
precision highp float;
in vec2 uv; out vec4 o;
float h11(float p){ p=fract(p*.1031); p*=p+33.33; p*=p+p; return fract(p); }
float h21(vec2 p){ vec3 q=fract(vec3(p.xyx)*.1031); q+=dot(q,q.yzx+33.33); return fract((q.x+q.y)*q.z); }
// value noise along one line: stretched along x, independent per line
float streak(float x, float seed){ float i=floor(x), f=fract(x); f=f*f*(3.-2.*f); return mix(h21(vec2(i,seed)), h21(vec2(i+1.,seed)), f); }
const mat3 RGB2YIQ = mat3(.299,.596,.211, .587,-.274,-.523, .114,-.322,.312);
const mat3 YIQ2RGB = mat3(1.,1.,1., .956,-.272,-1.106, .621,-.647,1.703);
`;

const VS = `#version 300 es
in vec2 p; out vec2 uv; void main(){ uv=p*.5+.5; gl_Position=vec4(p,0,1); }`;

const SRC = HEAD + `
uniform sampler2D cam, osd, mask; uniform vec2 tape, crop; uniform int rot;
uniform float mirror, frame, jit, track, zoom, live, useMask;
vec3 cam1(vec2 w){
  vec2 c=w-.5;
  vec2 s = rot==1? vec2(c.y,-c.x) : rot==2? -c : rot==3? vec2(-c.y,c.x) : c;
  vec2 q=.5+s*crop/zoom;
  if(mirror>.5) q.x=1.-q.x;
  if(live<.5) return vec3(.08);
  vec3 pc=texture(cam,q).rgb;
  if(useMask>.5) pc=mix(vec3(1.),pc,smoothstep(.3,.7,texture(mask,q).r)); // cutout: white behind the person
  return pc;
}
void main(){
  float line=floor(uv.y*tape.y);
  // line timing error: random per line + slow wobble. Gives the stair-stepped diagonals.
  float dx=(h21(vec2(line,frame))-.5)*jit + sin(line*.07+frame*.9)*jit*.5;
  float hs=smoothstep(.028,.0,uv.y);                       // head-switching band at the bottom
  dx+=hs*(6.+h11(frame)*8.);
  float band=fract(frame*.011+.3);                          // tracking roll (damaged/glitchy)
  dx+=track*smoothstep(.05,0.,abs(uv.y-band))*(h21(vec2(line,frame))*28.+6.);
  vec2 w=vec2(uv.x+dx/tape.x, uv.y);
  vec2 a=vec2(.3/tape.x,0.), b=vec2(0.,.3/tape.y);
  vec3 col=(cam1(w-a-b)+cam1(w+a-b)+cam1(w-a+b)+cam1(w+a+b)+cam1(w)*2.)/6.;
  vec4 g=texture(osd,w);
  col=mix(col,g.rgb,g.a);
  col*=smoothstep(.0,.014,w.x);                             // blanking at the start of each line
  col=mix(col, vec3(h21(vec2(floor(uv.x*tape.x*.5),line+frame))*.5), hs*.7);
  o=vec4(col,1);
}`;

const TAPE = HEAD + `
uniform sampler2D src, prev; uniform vec2 tape;
uniform float soft, sharp, cblur, cshift, ghost;
void main(){
  float px=1./tape.x, yn=0., wn=0., yw=0., ww=0., wc=0.; vec2 iq=vec2(0);
  for(int i=-22;i<=10;i++){
    float fi=float(i);
    vec3 c=RGB2YIQ*texture(src,vec2(uv.x+fi*px,uv.y)).rgb;
    float a=exp(-fi*fi/(2.*soft*soft)); yn+=c.x*a; wn+=a;
    float b=exp(-fi*fi/(18.*soft*soft)); yw+=c.x*b; ww+=b;
    // chroma: delayed by cshift and smeared to the right (fast rise, long tail)
    float k=-(fi+cshift);
    float d=k>=0. ? exp(-k/cblur) : exp(-k*k*.5);
    iq+=c.yz*d; wc+=d;
  }
  float y=yn/wn; y+=sharp*(y-yw/ww);                        // peaking: the halo / dark outline on edges
  vec3 cur=vec3(y,iq/wc);
  vec3 p=texture(prev,uv).rgb-vec3(0.,.5,.5);
  // pickup lag: everything lingers a bit, highlights much longer (light trails)
  float lag=min(.9, ghost*(1.+1.4*smoothstep(.55,1.,p.x)*step(cur.x,p.x)));
  vec3 m=mix(cur,p,vec3(lag,min(.9,lag*1.25),min(.9,lag*1.25)));
  o=vec4(m+vec3(0.,.5,.5),1.);
}`;

const BLOOM = HEAD + `
uniform sampler2D hist; uniform vec2 tape; uniform float thr;
void main(){
  float acc=0., n=0.;
  for(int i=-10;i<=10;i++) for(int j=-3;j<=3;j++){
    float fi=float(i), fj=float(j), w=exp(-fi*fi/40.-fj*fj/5.);
    acc+=max(texture(hist,uv+vec2(fi*4./tape.x,fj*3./tape.y)).x-thr,0.)*w; n+=w;
  }
  o=vec4(acc/n*6.,0.,0.,1.);
}`;

const OUT = HEAD + `
uniform sampler2D hist, bloom; uniform vec2 tape;
uniform float frame, cnoise, lnoise, sat, lift, gain, curve, con, bloomAmt, noiseMul, tint;
uniform float dof; uniform vec3 focus; // focus: x, y, radius (0..1, bottom-left origin)
void main(){
  vec3 a=texture(hist,uv).rgb-vec3(0.,.5,.5);
  if(dof>0.){ // cinematic: sharp oval around the subject, blur grows with distance
    vec2 d=vec2((uv.x-focus.x)*tape.x/tape.y,(uv.y-focus.y)/1.25);
    float dist=length(d), amt=dof*smoothstep(focus.z,focus.z+.3,dist);
    if(amt>.01){
      float r=(.004+amt*(.012+clamp((dist-focus.z)/.9,0.,1.)*.012));
      vec3 acc=a; float n=1.;
      for(int i=0;i<12;i++){
        float t=float(i)*2.39996, rr=sqrt((float(i)+.5)/12.);
        acc+=texture(hist,uv+vec2(cos(t)*rr*r,sin(t)*rr*r*tape.x/tape.y)).rgb-vec3(0.,.5,.5); n+=1.;
      }
      a=mix(a,acc/n,amt);
    }
  }
  vec2 iq2=texture(hist,uv+vec2(0.,1./tape.y)).yz-.5;     // chroma shared between neighbouring lines
  vec3 s=vec3(a.x,(a.yz+iq2)*.5);
  s.x+=texture(bloom,uv).r*bloomAmt;
  float line=floor(uv.y*tape.y), x=uv.x*tape.x, sd=h21(vec2(line,frame*1.37));
  s.x+=((streak(x/2.5,sd*91.)-.5)*lnoise + (h21(vec2(x,line+frame*.71))-.5)*lnoise*.45)*noiseMul;
  s.y+=(streak(x/20.+sd*7.,line*1.7+frame*3.1+11.)-.5)*cnoise*.55*noiseMul;
  s.z+=(streak(x/26.+sd*5.,line*1.3+frame*2.3+77.)-.5)*cnoise*noiseMul;
  s.yz*=sat;
  vec3 c=clamp(YIQ2RGB*s,0.,1.25);
  c=(1.-exp(-curve*c))/(1.-exp(-curve));                   // soft shoulder, mids pushed up
  c=mix(c,c*c*(3.-2.*c),con);
  c=lift+(gain-lift)*c;                                     // washed blacks, never quite white
  float Y=dot(c,vec3(.299,.587,.114));
  c+=tint*(vec3(.035,-.012,.022)*smoothstep(.5,1.,Y) + vec3(-.01,.014,-.006)*Y*(1.-Y)*4.);
  o=vec4(c,1.);
}`;

export const PRESETS = {
  'true vhs': {},
  contrast: { lift: 0.02, gain: 0.98, con: 0.7, sat: 1.1 },
  1998: { soft: 1.0, sharp: 0.6, cnoise: 0.06, lnoise: 0.035, ghost: 0.2, jit: 0.5 },
  'lo-fi': { lines: 0.6, soft: 2.2, cnoise: 0.14, sat: 0.8, bloom: 1.3 },
  damaged: { track: 1, jit: 2.5, cnoise: 0.3, lnoise: 0.15 },
  muted: { sat: 0.45, lift: 0.1, gain: 0.88 },
  rgb: { cshift: 9, cblur: 11, sat: 1.45 },
  aged: { sat: 0.6, tint: 3, lift: 0.1, ghost: 0.42 },
  glitchy: { track: 1, jit: 4, cshift: 6 },
};
const BASE = {
  lines: 1, jit: 0.45, track: 0, soft: 1.2, sharp: 0.8, cblur: 6, cshift: 2.8, ghost: 0.2,
  cnoise: 0.11, lnoise: 0.035, sat: 1.2, lift: 0.025, gain: 0.9, curve: 0.55, con: 0.18,
  bloom: 0.4, thr: 0.78, tint: 0.9,
};

/* "HD VHS": same tape, cleaner and sharper, more lines */
const CINE = (k) => ({ ...k, lines: k.lines * 1.5, jit: k.jit * 0.4, cnoise: k.cnoise * 0.45, lnoise: k.lnoise * 0.4,
  ghost: k.ghost * 0.6, soft: Math.max(1.1, k.soft * 1.05), sharp: k.sharp + 0.25, cshift: k.cshift * 1.2, cblur: k.cblur * 1.1,
  track: 0 });
const eff = (preset, cine) => (cine ? CINE({ ...BASE, ...PRESETS[preset] }) : { ...BASE, ...PRESETS[preset] });

export function createVHS(canvas) {
  const gl = canvas.getContext('webgl2', { preserveDrawingBuffer: true, antialias: false, alpha: false });
  if (!gl) throw new Error('This browser has no WebGL2.');
  const half = gl.getExtension('EXT_color_buffer_float');
  const [IF, TY] = half ? [gl.RGBA16F, gl.HALF_FLOAT] : [gl.RGBA8, gl.UNSIGNED_BYTE];

  const vao = gl.createVertexArray();
  gl.bindVertexArray(vao);
  gl.bindBuffer(gl.ARRAY_BUFFER, gl.createBuffer());
  gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
  gl.enableVertexAttribArray(0);
  gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

  const prog = (fs) => {
    const p = gl.createProgram();
    for (const [type, s] of [[gl.VERTEX_SHADER, VS], [gl.FRAGMENT_SHADER, fs]]) {
      const sh = gl.createShader(type);
      gl.shaderSource(sh, s);
      gl.compileShader(sh);
      if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh));
      gl.attachShader(p, sh);
    }
    gl.bindAttribLocation(p, 0, 'p');
    gl.linkProgram(p);
    if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(p));
    p.loc = {};
    return p;
  };
  const P = { src: prog(SRC), tape: prog(TAPE), bloom: prog(BLOOM), out: prog(OUT) };

  const tex = () => {
    const t = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, t);
    for (const [k, v] of [[gl.TEXTURE_MIN_FILTER, gl.LINEAR], [gl.TEXTURE_MAG_FILTER, gl.LINEAR],
      [gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE], [gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE]]) gl.texParameteri(gl.TEXTURE_2D, k, v);
    return t;
  };
  const target = (w, h) => {
    const t = tex();
    gl.texImage2D(gl.TEXTURE_2D, 0, IF, w, h, 0, gl.RGBA, TY, null);
    const fb = gl.createFramebuffer();
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
    gl.clearColor(0, 0.5, 0.5, 1); // YIQ black, so the first frame has nothing to ghost from
    gl.clear(gl.COLOR_BUFFER_BIT);
    return { t, fb, w, h };
  };
  const camTex = tex();
  const osdTex = tex();
  const maskTex = tex();
  gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, true); // all textures bottom-up, like the framebuffers

  let T = null; // tape-space targets
  let ping = 0;

  const use = (p, fb, w, h, texs) => {
    gl.useProgram(p);
    gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
    gl.viewport(0, 0, w, h);
    Object.entries(texs).forEach(([name, t], i) => {
      gl.activeTexture(gl.TEXTURE0 + i);
      gl.bindTexture(gl.TEXTURE_2D, t);
      u1i(p, name, i);
    });
  };
  const loc = (p, n) => (n in p.loc ? p.loc[n] : (p.loc[n] = gl.getUniformLocation(p, n)));
  const u1i = (p, n, v) => gl.uniform1i(loc(p, n), v);
  const uf = (p, vals) => {
    for (const [n, v] of Object.entries(vals)) {
      const l = loc(p, n);
      if (Array.isArray(v)) gl.uniform2f(l, v[0], v[1]);
      else gl.uniform1f(l, v);
    }
  };
  const u3 = (p, n, v) => gl.uniform3f(loc(p, n), v[0], v[1], v[2]);
  const draw = () => gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

  return {
    /* Tape size for a world aspect (w/h). 240 lines across the short side of a
       landscape frame, more for portrait; 2 samples per square pixel along a line. */
    size(aspect, preset, cine) {
      const k = eff(preset, cine).lines;
      const L = Math.round((240 * k) / Math.min(1, aspect));
      return { N: Math.round(L * aspect * 2), L };
    },
    uploadMask(u8, w, h) {
      gl.bindTexture(gl.TEXTURE_2D, maskTex);
      gl.pixelStorei(gl.UNPACK_ALIGNMENT, 1);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.R8, w, h, 0, gl.RED, gl.UNSIGNED_BYTE, u8);
    },
    uploadOSD(c) {
      gl.bindTexture(gl.TEXTURE_2D, osdTex);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, c);
    },
    /* s: { video, live, aspect, rot, mirror, zoom, preset, frame, shake } */
    render(s) {
      const k = eff(s.preset, s.cine);
      const { N, L } = this.size(s.aspect, s.preset, s.cine);
      if (!T || T.N !== N || T.L !== L) {
        T = { N, L, src: target(N, L), hist: [target(N, L), target(N, L)],
          bloom: target(Math.ceil(N / 4), Math.ceil(L / 4)) };
      }
      if (s.live) {
        gl.bindTexture(gl.TEXTURE_2D, camTex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, s.video);
      }
      const vw = s.video.videoWidth || 16;
      const vh = s.video.videoHeight || 9;
      const disp = s.rot % 2 ? 1 / s.aspect : s.aspect; // viewfinder aspect on the screen
      const ac = vw / vh;
      const crop = ac > disp ? [disp / ac, 1] : [1, ac / disp];
      const tape = [N, L];

      use(P.src, T.src.fb, N, L, { cam: camTex, osd: osdTex, mask: maskTex });
      u1i(P.src, 'rot', s.rot);
      uf(P.src, { tape, crop, mirror: +s.mirror, frame: s.frame, jit: k.jit * (1 + s.shake * 2),
        track: k.track, zoom: s.zoom, live: +s.live, useMask: +!!s.cut });
      draw();

      const prev = T.hist[ping];
      const cur = T.hist[(ping ^= 1)];
      use(P.tape, cur.fb, N, L, { src: T.src.t, prev: prev.t });
      uf(P.tape, { tape, soft: k.soft, sharp: k.sharp, cblur: k.cblur, cshift: k.cshift, ghost: k.ghost });
      draw();

      use(P.bloom, T.bloom.fb, T.bloom.w, T.bloom.h, { hist: cur.t });
      uf(P.bloom, { tape, thr: k.thr });
      draw();

      use(P.out, null, canvas.width, canvas.height, { hist: cur.t, bloom: T.bloom.t });
      u3(P.out, 'focus', s.focus || [0.5, 0.5, 0.2]);
      uf(P.out, { dof: s.cine ? (s.dof ?? 0.85) : 0, tape, frame: s.frame, cnoise: k.cnoise, lnoise: k.lnoise, sat: k.sat, lift: k.lift,
        gain: k.gain, curve: k.curve, con: k.con, bloomAmt: k.bloom, noiseMul: 1 + s.shake * 1.5, tint: k.tint });
      draw();
    },
  };
}
