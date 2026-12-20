// 말한 사람 나누기 계산 시험 (지어낸 값만 씁니다).  node web/test/speakers.test.js
"use strict";
var path = require("path");
global.self = global;
require(path.join(__dirname, "..", "speakers.js"));
var S = global.SorigulSpk, pass = 0, fail = 0;
function ok(c, name) { if (c) pass++; else { fail++; console.error("FAIL: " + name); } }
function vec(a, b, c) { return S.normalize(Float32Array.from([a, b, c])); }

ok(S.SR === 16000 && S.EMB_FILE === "voxceleb_resnet34_LM", "기본 값");
var v = S.normalize(Float32Array.from([3, 4]));
ok(Math.abs(v[0] - 0.6) < 1e-6 && Math.abs(v[1] - 0.8) < 1e-6, "길이를 1로 맞춤");

// 세 무리: 가까운 것끼리 묶인다
var embs = [vec(1, 0.02, 0), vec(0.98, 0, 0.03), vec(0, 1, 0.02), vec(0.01, 0.97, 0), vec(0, 0.02, 1), vec(0.03, 0, 0.99)];
var lab = S.cluster(embs, null, { threshold: 0.55 });
ok(lab[0] === lab[1] && lab[2] === lab[3] && lab[4] === lab[5], "같은 목소리는 한 무리");
ok(new Set(lab).size === 3, "자동으로 세 사람");
ok(new Set(S.cluster(embs, null, { count: 2 })).size === 2, "사람 수를 정하면 그 수로");
ok(new Set(S.cluster(embs, null, { count: 9 })).size === 6, "조각보다 많이 나누지는 않음");
ok(S.cluster([], null, {}).length === 0, "빈 입력");
ok(new Set(S.cluster([vec(1, 0, 0), vec(1, 0.01, 0)], null, { threshold: 0.55 })).size === 1, "한 사람");

// 울림이 많은 녹음: 한 사람의 지문이 둘로 갈려도 다시 합친다. 깨끗한 녹음의 두 사람은 합치지 않는다. (지어낸 값)
var seed = 7;
function rnd() { seed = (seed * 1103515245 + 12345) % 2147483648; return seed / 2147483648; }
function gauss() { var s = 0; for (var g = 0; g < 6; g++) s += rnd(); return (s - 3) / 0.707; }
function unit(dim, at) { var v = new Float32Array(dim); v[at] = 1; return v; }
function mix(a, b, wb) { var v = new Float32Array(a.length); for (var d = 0; d < v.length; d++) v[d] = a[d] + b[d] * wb; return v; }
function blob(center, noise, count) {
  var out = [];
  for (var c = 0; c < count; c++) { var v = new Float32Array(center.length); for (var d = 0; d < v.length; d++) v[d] = center[d] + gauss() * noise; out.push(S.normalize(v)); }
  return out;
}
var ADAPT = { ratio: 1.6, cap: 0.72, minMembers: 5 };
var noisy = blob(mix(unit(64, 0), unit(64, 1), 0.45), 0.125, 12).concat(blob(mix(unit(64, 0), unit(64, 1), -0.45), 0.125, 12), blob(unit(64, 2), 0.125, 12));
ok(new Set(S.cluster(noisy, null, { threshold: 0.55 })).size === 3, "울림이 많으면 한 사람이 둘로 갈림 (합치기 전)");
var merged = S.cluster(noisy, null, { threshold: 0.55, adapt: ADAPT });
ok(new Set(merged).size === 2 && merged[0] === merged[12] && merged[0] !== merged[24], "갈린 한 사람은 다시 합치고 다른 사람은 그대로");
var clean = blob(mix(unit(64, 3), unit(64, 4), 0.68), 0.03, 8).concat(blob(mix(unit(64, 3), unit(64, 4), -0.68), 0.03, 8));
var cl = S.cluster(clean, null, { threshold: 0.55, adapt: ADAPT });
ok(new Set(cl).size === 2 && cl[0] !== cl[8], "깨끗한 녹음의 두 사람은 합치지 않음");
ok(new Set(S.cluster(noisy.slice(0, 4).concat(noisy.slice(12, 16)), null, { threshold: 0.55, adapt: ADAPT })).size >= 2, "조각이 몇 개뿐인 묶음은 이 기준으로 합치지 않음");

// 다듬기: 아주 짧은 조각은 버리고, 가까운 같은 사람 조각은 잇는다
var fps = S.SR / S.HOP, n = Math.round(fps * 20), line = new Int32Array(n).fill(-1), i;
for (i = 0; i < Math.round(fps * 5); i++) line[i] = 0;
for (i = Math.round(fps * 5.2); i < Math.round(fps * 8); i++) line[i] = 0;          // 0.2초 쉼 → 이어짐
for (i = Math.round(fps * 9); i < Math.round(fps * 9.1); i++) line[i] = 1;          // 0.1초 → 버림
for (i = Math.round(fps * 10); i < Math.round(fps * 15); i++) line[i] = 1;
var turns = S.smooth(line, S.SR * 20);
ok(turns.length === 2, "두 차례로 다듬음 (" + JSON.stringify(turns) + ")");
ok(turns[0][2] === 0 && turns[0][0] < 0.2 && Math.abs(turns[0][1] - 8) < 0.2, "첫 차례 시각");
ok(turns[1][2] === 1 && Math.abs(turns[1][0] - 10) < 0.2 && Math.abs(turns[1][1] - 15) < 0.2, "둘째 차례 시각");
ok(turns.every(function (t) { return t[0] >= 0 && t[1] <= 20; }), "녹음 길이를 넘지 않음");

// 소리 값 계산: 틀 수와 크기
var wave = new Float32Array(S.SR); for (i = 0; i < wave.length; i++) wave[i] = Math.sin(i * 0.05) * 0.3;
var fb = S.fbank(wave);
ok(fb && fb.frames > 90 && fb.frames < 100 && fb.data.length === fb.frames * 80, "1초 소리의 틀 수");
ok(Array.prototype.every.call(fb.data, Number.isFinite), "값이 모두 수");

// 목소리 기억하기: diarize 는 사람 번호 자리마다 목소리 중심(길이 1)과 모델 이름을 함께 돌려줍니다 (흉내 낸 모델, 지어낸 벡터)
(async function () {
  ok(typeof S.VOICE_MODEL === "string" && /^web\//.test(S.VOICE_MODEL), "목소리 모델 이름은 웹판 것");
  var frames = Math.ceil(S.WIN / S.HOP), calls = 0;
  var models = {
    segment: async function () { var d = new Float32Array(frames * 7); for (var f = 0; f < frames; f++) d[f * 7 + 1] = 5; return { data: d, frames: frames }; },
    // 창 차례대로 불리므로, 앞 네 창(0~20초)은 한 사람, 뒤 창은 다른 사람의 벡터를 돌려줍니다
    embed: async function () { var w = calls++; return w < 4 ? Float32Array.from([3, 0.1, 0, 0]) : Float32Array.from([0, 0.2, 2, 0]); }
  };
  var res = await S.diarize(models, new Float32Array(S.SR * 40), { step: S.WIN / 2 });
  ok(res.speakers === 2 && res.turns[0][2] === 0, "두 사람으로 나눔 (" + res.speakers + ")");
  ok(Array.isArray(res.voices) && res.voices.length === 2, "사람마다 목소리 하나");
  var a = res.voices[0], b = res.voices[1];
  var len = function (v) { return Math.sqrt(v.reduce(function (s, x) { return s + x * x; }, 0)); };
  ok(Math.abs(len(a) - 1) < 1e-5 && Math.abs(len(b) - 1) < 1e-5, "목소리 벡터는 길이 1");
  ok(a[0] > 0.99 && b[2] > 0.99, "먼저 말한 사람(0번)의 목소리가 0번 자리에");
  ok(Array.isArray(a) && !(a instanceof Float32Array), "JSON 으로 넘길 수 있는 보통 배열");
  var empty = await S.diarize({ segment: async function () { return { data: new Float32Array(frames * 7), frames: frames }; }, embed: models.embed }, new Float32Array(S.SR * 12), {});
  ok(empty.speakers === 0 && Array.isArray(empty.voices) && empty.voices.length === 0, "말소리가 없으면 목소리도 없음");
  console.log("RESULT: " + pass + " passed, " + fail + " failed");
  process.exit(fail ? 1 : 0);
})();
