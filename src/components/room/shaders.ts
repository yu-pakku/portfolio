/**
 * 雨の部屋のシェーダー（WebGL2 / GLSL ES 3.00）。試作（room-prototype/index.html）と同じもの。
 * - ROOM_*：部屋の写真に、テレビの照明・窓の水滴・ブラウン管・カーテンの揺れなどを重ねる
 * - DUST_*：テレビの光の中だけに見える埃（点で描き、加算で重ねる）
 */

export const ROOM_VS = `#version 300 es
in vec2 p; void main(){ gl_Position = vec4(p,0.,1.); }`;

export const ROOM_FS = `#version 300 es
precision highp float;
out vec4 o;
uniform sampler2D uBase,uBaseBlur,uLOff,uLOn,uOut,uOutBlur,uMask,uDepth,uScreen,uDrops,uShelfE,uSlotE,uConA;
uniform float uCon, uConAmt;  // ゲーム機に差さっているソフトの番号と、表示の強さ
uniform float uEmpty[6];     // 棚のカセットが抜けているか（0..1）
uniform vec4 uSlot[6];       // 棚のカセットの範囲
uniform float uSlotEmpty;    // ゲーム機のスロットが空か
uniform vec4 uHi; uniform float uHiAmt;   // カーソルを合わせた物の範囲と強さ
uniform float uLed;          // 電源ランプ（1 = 写真のまま、0 = 消灯、1より上 = 点滅の明るい瞬間）
uniform vec4 uMap;          // 画面の画素 → 画像の画素（1672×941 基準）
uniform vec2 uRes;
uniform float uT,uK,uScreenOn,uExp,uFlash,uRain,uSway,uLines,uMaskAmt;
uniform float uGlitch, uGP, uGS, uGI;   // 画面のノイズ演出：種類（0 = なし、4〜6）、進み具合 0..1、乱数の種、強さ
uniform vec3 uTint;
uniform vec4 uCar;          // x: 位置(0..1)  y: 向き  z: 強さ  w: 種類
const vec2 IMG = vec2(1672.,941.);
const vec4 SCR = vec4(640.,175.,1032.,462.);   // ブラウン管のガラス
const vec2 WIN = vec2(340.,410.);              // 窓の外の画像の範囲

const vec4 SHP = vec4(680.,580.,990.,690.);    // 空の棚の画像の範囲
const vec4 SLP = vec4(760.,715.,910.,805.);    // 空のスロットの画像の範囲
float rectMask(vec2 p, vec4 r, float f){ vec2 a = smoothstep(r.xy - f, r.xy + f, p) * smoothstep(r.zw + f, r.zw - f, p); return a.x*a.y; }
float hash(vec2 p){ return fract(sin(dot(p,vec2(12.9898,78.233)))*43758.5453); }

vec3 outside(vec2 w){            // w: 窓の外の画像の座標(0..1)
  vec3 c = texture(uOut, w).rgb;
  // 窓の外だけを通る車の光（ぼけた2つのライトと、濡れた路面への映り込み）
  if(uCar.z > 0.){
    vec2 px = w*WIN;
    float y = 352.;
    for(int i=0;i<2;i++){
      float x = mix(-40., WIN.x+40., uCar.x) + float(i)*14.*uCar.y;
      float d = length((px - vec2(x,y))/vec2(1.,1.15));
      vec3 lc = uCar.w > .5 ? vec3(1.,.25,.18) : vec3(1.,.9,.75);
      c += lc * uCar.z * (exp(-d*d/60.)*.9 + exp(-d*d/900.)*.12);
      float r = length((px - vec2(x, y+22.))/vec2(1.6,5.));
      c += lc * uCar.z * exp(-r*r/40.)*.18;
    }
  }
  c += uFlash * vec3(.55,.6,.78) * (.35 + c);
  return c;
}

void main(){
  vec2 fc = vec2(gl_FragCoord.x, uRes.y - gl_FragCoord.y);
  vec2 ip = fc*uMap.xy + uMap.zw;
  vec2 uv = ip/IMG;
  if(uv.x<0.||uv.y<0.||uv.x>1.||uv.y>1.){ o = vec4(0.,0.,0.,1.); return; }

  vec4 m = texture(uMask, uv);      // r: カーテン  g: 手前の家具  b: 窓ガラス
  // カーテンのわずかな揺れ（下ほど大きく、周期をずらした2つの波）
  float sway = m.r * smoothstep(.05,.78,uv.y) * uSway *
    (sin(uv.y*21. + uT*.55 + sin(uT*.11)*2.3) + .55*sin(uv.y*37. - uT*.38 + 1.7));
  vec2 su = uv + vec2(sway*.0011, 0.);

  // 被写界深度：テレビ付近にピント、手前の家具はぼける
  float d = texture(uDepth, uv).r;
  float coc = smoothstep(.10,.42, d - .33) * .9 + smoothstep(.12,.30, .33 - d)*.35;
  vec3 col = mix(texture(uBase, su).rgb, texture(uBaseBlur, su).rgb, clamp(coc,0.,1.));

  // カセットを抜いた場所は、空の棚・空のスロットの写真に差し替える（照明を掛ける前）
  float e = 0.;
  for(int i=0;i<6;i++) e = max(e, uEmpty[i]*rectMask(ip, uSlot[i], 1.5));
  if(e > 0.) col = mix(col, texture(uShelfE, (ip - SHP.xy)/(SHP.zw - SHP.xy)).rgb, e);
  float se = uSlotEmpty*rectMask(ip, vec4(786.,727.,883.,790.), 2.);
  if(se > 0.) col = mix(col, texture(uSlotE, (ip - SLP.xy)/(SLP.zw - SLP.xy)).rgb, se);
  // 差さっているカセット：棚から飛んできたものと同じ見た目（棚の写真を横向きにし、ゲーム機の位置の陰影に合わせたもの）
  if(uConAmt > 0.){
    vec2 cu = (ip - vec2(782.,730.))/vec2(105.,58.);
    if(cu.x >= 0. && cu.x <= 1. && cu.y >= 0. && cu.y <= 1.){ vec4 c = texture(uConA, vec2(cu.x, (uCon + clamp(cu.y,.004,.996))/6.)); col = mix(col, c.rgb, c.a*uConAmt); }
  }

  // テレビの光：消灯版と強く点灯版から取った明るさの比率を、画面の明るさで動かす
  vec3 lo = texture(uLOff, uv).rgb*2.;
  vec3 ln = texture(uLOn, uv).rgb*8.;
  const float KB = .12;
  vec3 L = uK < KB ? mix(lo, vec3(1.), uK/KB) : vec3(1.) + (ln - 1.)*((uK-KB)/(1.-KB))*uTint;
  col *= L;

  // 窓：雨粒の屈折
  if(m.b > .003){
    vec2 w = uv*IMG/WIN;
    vec4 dr = texture(uDrops, w);
    vec2 n = (dr.rg - .5)*2.;
    vec3 clear = outside(w);
    vec3 fog = texture(uOutBlur, w).rgb + uFlash*vec3(.4,.45,.6);
    vec3 bg = mix(clear, fog, .62*uRain + .2) * .9;
    float a = dr.a*uRain;
    float edge = clamp(length(n), 0., 1.);
    // 水滴はレンズ：外の景色を縮めて上下逆に近い形で映す
    vec3 refr = outside(w - n*vec2(.16,.13)) * (1.15 - edge*.55);
    vec3 g = mix(bg, refr, a);
    g *= 1. - a*smoothstep(.55,1.,edge)*.45;                          // 縁が暗い
    g += a * pow(max(0., -n.y*.7 - n.x*.3), 8.) * .35 * (.25 + uK);  // 部屋の光の映り込み
    g += a * pow(max(0., n.y*.6 + n.x*.5), 10.) * .12;               // 街灯の映り込み
    col = mix(col, g, m.b);
  }

  // ブラウン管：湾曲・走査線・蛍光体の縦じま・わずかな色ずれ
  vec2 sp = (ip - SCR.xy)/(SCR.zw - SCR.xy);
  if(sp.x>-.02 && sp.y>-.02 && sp.x<1.02 && sp.y<1.02){
    vec2 c = sp - .5;
    c *= 1. + .085*dot(c,c);
    vec2 q = c + .5;
    vec2 e = abs(c)*2.;
    float box = smoothstep(1.0,.965, e.x) * smoothstep(1.0,.955, e.y);
    float corner = 1. - smoothstep(.86,.98, length(max(e - vec2(.86,.84), 0.))/0.16);
    float inside = box*corner;
    float ca = .0016;
    // ノイズ演出：映像の座標をずらし、雑音・明るさの乱れを足す（試作の種類 4・5・6 だけ）
    vec2 gq = q; float gNoise = 0., gBright = 0., gca = 0.;
    if(uGlitch > .5){
      float env = sin(3.14159*clamp(uGP,0.,1.));
      float tick = floor(uGP*14.);
      if(uGlitch < 4.5){            // 4 色ずれ明滅：色が左右に割れ、明るさがちらつく
        gca = env*.014*(.4 + hash(vec2(tick, uGS)));
        gBright = env*(hash(vec2(tick, uGS + 2.)) - .5)*.7;
        gq.x += env*.005*sin(q.y*90. + uGS*10. + tick);
      } else {                      // 5 ビリッ：全体が細かく震え、白い線が走る（uGI = 強さ。6 は細い裂けも加える）
        float k2 = env*uGI;
        gq.x += k2*.014*(hash(vec2(floor(q.y*70.), tick + uGS)) - .5);
        float ly = hash(vec2(uGS, 9.)), ly2 = hash(vec2(uGS, 4.));
        gBright = k2*(exp(-pow((q.y - ly)*140., 2.))*1.4 + (uGI > 1.5 ? exp(-pow((q.y - ly2)*220., 2.))*.9 : 0.));
        gNoise = env*.14*min(uGI, 1.3);
        if(uGlitch > 5.5){
          float band = floor(q.y*40. + uGS*5.);
          float on = step(.78, hash(vec2(band, uGS + tick*.21)));
          gq.x += env*on*.03*(hash(vec2(band, uGS*2.)) - .5)*2.;
        }
      }
    }
    vec3 em = vec3(texture(uScreen, gq+vec2(ca+gca,0.)).r, texture(uScreen, gq).g, texture(uScreen, gq-vec2(ca+gca,0.)).b);
    if(gNoise > 0.) em = mix(em, vec3(hash(fc*.37 + uT*91.7)), clamp(gNoise,0.,1.));
    em *= max(0., 1. + gBright);
    float scan = .8 + .2*sin(q.y*uLines*3.14159);
    float tri = mod(floor(fc.x), 3.);
    vec3 mask = mix(vec3(1.), tri < 1. ? vec3(1.,.86,.86) : tri < 2. ? vec3(.86,1.,.86) : vec3(.86,.86,1.), uMaskAmt);
    float vig = 1. - .35*dot(c,c)*2.2;
    em *= scan * mask * vig;
    col = col*(1. - .45*uScreenOn*inside) + em*uScreenOn*inside*1.05;
  }

  // 電源ランプ
  float ld = length((ip - vec2(836.,852.5))*vec2(1.,1.25));
  col = mix(col, col*.22, (1. - min(uLed,1.))*smoothstep(4.5,1.,ld));
  col += vec3(1.,.48,.12)*max(uLed - 1., 0.)*(exp(-ld*ld/3.)*.5 + exp(-ld*ld/90.)*.08);
  // カーソルを合わせた物をわずかに明るく
  if(uHiAmt > .001) col *= 1. + uHiAmt*.5*rectMask(ip, uHi, 2.);

  // 遠雷：窓の近くだけ一瞬明るく
  float nearWin = smoothstep(.75,.0, distance(uv*vec2(1.,.8), vec2(.12,.22)));
  col += uFlash*nearWin*.07*vec3(.65,.72,.9);

  // 露出・暗部の持ち上げ・周辺減光・粒子
  col *= exp2(uExp);
  col = pow(max(col,0.), vec3(.93));
  vec2 vc = (fc/uRes - .5)*vec2(1., uRes.y/uRes.x);
  col *= mix(1., .78, smoothstep(.35, .95, length(vc)*1.35));
  col += (hash(fc + fract(uT*7.)*91.) - .5) * .022;
  o = vec4(col, 1.);
}`;

export const DUST_VS = `#version 300 es
in vec4 a;        // x, y（画像の画素）, 大きさ, 明るさ
uniform vec4 uMap; uniform vec2 uRes; uniform float uScale;
out float vA;
void main(){
  vec2 fc = (a.xy - uMap.zw)/uMap.xy;
  vec2 cl = vec2(fc.x/uRes.x*2.-1., 1.-fc.y/uRes.y*2.);
  gl_Position = vec4(cl,0.,1.);
  gl_PointSize = a.z*uScale;
  vA = a.w;
}`;

export const DUST_FS = `#version 300 es
precision mediump float;
in float vA; out vec4 o; uniform vec3 uTint;
void main(){
  float r = length(gl_PointCoord - .5)*2.;
  float s = smoothstep(1., .0, r);
  o = vec4(mix(vec3(1.), uTint, .5)*s*s*vA, 1.);
}`;
