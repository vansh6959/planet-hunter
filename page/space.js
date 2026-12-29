// Draws the star and planet. This text is a "shader": a tiny program the graphics card runs
// once for every pixel. For each pixel we shoot a straight line (a ray) into space and ask
// what it hits. All lengths are in star radii, so the star is always a ball of size 1.

const PIXEL_PROGRAM = `#version 300 es
precision highp float;
out vec4 result;
uniform vec2 size;            // picture size in pixels
uniform vec3 eye, ahead, right, up;
uniform float zoom;           // smaller = more zoomed in
uniform vec3 planet;          // where the planet is
uniform float planetSize;
uniform vec3 orbitTop;        // points straight up out of the orbit
uniform float orbitSize;
uniform vec3 starColour, dark, light, glow;
uniform int kind;             // 0 = gas giant, 1 = rock, 2 = hazy
uniform float seed, time, ring;

float random(vec3 p) {
  p = fract(p * vec3(.1031, .1030, .0973));
  p += dot(p, p.yxz + 33.33);
  return fract((p.x + p.y) * p.z);
}
float bumps(vec3 p) {         // smooth random hills
  vec3 i = floor(p), f = fract(p);
  f = f * f * (3. - 2. * f);
  return mix(mix(mix(random(i), random(i + vec3(1,0,0)), f.x), mix(random(i + vec3(0,1,0)), random(i + vec3(1,1,0)), f.x), f.y),
             mix(mix(random(i + vec3(0,0,1)), random(i + vec3(1,0,1)), f.x), mix(random(i + vec3(0,1,1)), random(i + vec3(1,1,1)), f.x), f.y), f.z);
}
float clouds(vec3 p) {        // big hills plus smaller and smaller ones
  float sum = 0., share = .5;
  for (int i = 0; i < 5; i++) { sum += share * bumps(p); p = p * 2.03 + 7.1; share *= .5; }
  return sum;
}

vec3 farStars(vec3 ray) {
  vec3 p = ray * 90., cell = floor(p);
  float chance = random(cell);
  if (chance < .965) return vec3(0);
  vec3 spot = cell + .3 + .4 * vec3(random(cell + 1.), random(cell + 2.), random(cell + 3.));
  float d = length(cross(ray, spot));
  return vec3(.85, .92, 1.) * smoothstep(.16 * min(zoom * 2., 1.), .0, d) * (.25 + 20. * (chance - .965));
}

vec3 starSurface(vec3 n, float facing) {
  // The edge looks darker than the middle. That is why real dips are round at the bottom.
  float edge = 1. - .32 * (1. - facing) - .22 * (1. - facing) * (1. - facing);
  float grain = clouds(n * 9. + time * .04) - .5;
  return starColour * edge * (1. + .3 * grain) * 1.02;
}

vec3 planetSurface(vec3 n, vec3 ray) {
  vec3 toStar = normalize(-planet), side = cross(orbitTop, toStar);
  vec3 p = vec3(dot(n, side), dot(n, orbitTop), dot(n, toStar));
  float nearness = 1. / length(planet);   // a close star lights a bit more than half the planet
  float sun = clamp((dot(n, toStar) + nearness) / (1. + nearness), 0., 1.);
  float facing = max(dot(n, -ray), 0.);
  vec3 colour; float heat = smoothstep(-.3, 1., p.z);
  if (kind == 0) {
    float swirl = clouds(p * vec3(3., 6., 3.) + seed) - .5;
    float band = .5 + .5 * sin(p.y * 17. + swirl * 5. + seed);
    colour = mix(dark, light, band * .75 + swirl * .6 + .1);
  } else if (kind == 1) {
    float land = clouds(p * 4. + seed), fine = clouds(p * 15. + seed);
    colour = mix(dark, light, smoothstep(.3, .7, land) * .7 + fine * .4);
    float crack = 1. - smoothstep(.0, .035, abs(clouds(p * 3. + seed + 9.) - .5));
    colour *= 1. - .6 * crack;
  } else {
    float haze = clouds(p * vec3(2., 5., 2.) + seed);
    colour = mix(dark, light, smoothstep(.2, .8, haze * .6 + .3 * abs(p.y) + .1));
  }
  vec3 seen = colour * mix(starColour, vec3(1), .4) * (sun * 1.15 + .04);
  seen += glow * (heat * .55 + .03);
  if (kind != 1) seen += light * pow(1. - facing, 3.) * sun * .7;  // thin bright air at the edge
  return seen;
}

void main() {
  vec2 spot = (2. * gl_FragCoord.xy - size) / size.y * zoom;
  vec3 ray = normalize(ahead + spot.x * right + spot.y * up);
  float pixel = 2. * zoom / size.y;       // how wide one pixel is, one unit away

  vec3 colour = farStars(ray);

  // Closest point of the ray to the star's middle.
  float starFar = dot(-eye, ray);
  vec3 starNear = eye + ray * starFar;
  float starMiss = length(starNear);
  float ball = max(1., starFar * pixel * 1.3);   // never thinner than a pixel, even from far away
  bool starAhead = starFar > 0.;

  // Closest point of the ray to the planet's middle.
  float planetFar = dot(planet - eye, ray);
  vec3 planetNear = eye - planet + ray * planetFar;
  float planetMiss = length(planetNear);
  float planetCover = planetFar > 0. ? clamp((planetSize - planetMiss) / (planetFar * pixel) + .5, 0., 1.) : 0.;
  vec3 planetColour = vec3(0);
  if (planetCover > 0.) {
    float rise = sqrt(max(planetSize * planetSize - planetMiss * planetMiss, 0.));
    planetColour = planetSurface(normalize(planetNear - ray * rise), ray);
  }
  bool planetInFront = planetFar < starFar || !starAhead;
  if (!planetInFront) colour = mix(colour, planetColour, planetCover);

  // The orbit, as a thin line. A guide only: it is not really there.
  float slope = dot(ray, orbitTop), ringFar = -dot(eye, orbitTop) / slope;
  float line = 0.;
  if (ringFar > 0. && abs(slope) > .001) {
    float gap = abs(length(eye + ray * ringFar) - orbitSize);
    float width = max(ringFar * pixel / max(abs(slope), .08), .0005);
    line = ring * smoothstep(1.6, .4, gap / width) * smoothstep(.0, .06, abs(slope));
  }
  if (ringFar >= starFar) colour = mix(colour, vec3(.45), line);

  if (starAhead) {
    float away = max(starMiss / ball - 1., 0.);
    colour += starColour * (.45 * exp(-away * 7.) + .10 * exp(-away * 1.6));
    float cover = clamp((ball - starMiss) / (starFar * pixel) + .5, 0., 1.);
    if (cover > 0.) {
      float facing = sqrt(max(1. - starMiss * starMiss, 0.));
      vec3 surface = ball > 1. ? starColour : starSurface(normalize(starNear - ray * facing), facing);
      colour = mix(colour, surface, cover);
    }
  }
  if (ringFar < starFar) colour = mix(colour, vec3(.45), line);
  if (planetInFront) colour = mix(colour, planetColour, planetCover);

  result = vec4(pow(clamp(colour, 0., 1.), vec3(.85)), 1.);
}`;

const CORNERS_PROGRAM = `#version 300 es
void main() { gl_Position = vec4(gl_VertexID == 1 ? 3. : -1., gl_VertexID == 2 ? 3. : -1., 0., 1.); }`;

// Returns a function that draws one picture, or null if this browser cannot do 3D.
function openSpace(canvas) {
  const gl = canvas.getContext("webgl2", { antialias: false });
  if (!gl) return null;
  const program = gl.createProgram();
  for (const [type, source] of [[gl.VERTEX_SHADER, CORNERS_PROGRAM], [gl.FRAGMENT_SHADER, PIXEL_PROGRAM]]) {
    const shader = gl.createShader(type);
    gl.shaderSource(shader, source);
    gl.compileShader(shader);
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader));
    gl.attachShader(program, shader);
  }
  gl.linkProgram(program);
  if (!gl.getProgramParameter(program, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(program));
  gl.useProgram(program);
  gl.bindVertexArray(gl.createVertexArray());
  const places = {};
  const place = (name) => places[name] ??= gl.getUniformLocation(program, name);

  return (scene) => {
    const sharp = Math.min(window.devicePixelRatio || 1, 1.5);  // more is slow and hard to notice
    const width = Math.round(canvas.clientWidth * sharp), height = Math.round(canvas.clientHeight * sharp);
    if (canvas.width !== width || canvas.height !== height) { canvas.width = width; canvas.height = height; }
    gl.viewport(0, 0, width, height);
    gl.uniform2f(place("size"), width, height);
    for (const [name, value] of Object.entries(scene)) {
      if (name === "kind") gl.uniform1i(place(name), value);
      else if (Array.isArray(value)) gl.uniform3fv(place(name), value);
      else gl.uniform1f(place(name), value);
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3);
  };
}
