// 소리글 웹판 — 설정의 '휴대폰에서 앱처럼 쓰기'
// 글과 단추는 web/build.py 가 설정 창에 넣어 둡니다. 여기서는 단추를 언제 보일지만 정합니다.
// 서비스 워커는 쓰지 않습니다 (새 판은 ?v= 로 받아 갑니다).
(function () {
  "use strict";
  var asked = null;              // 브라우저가 건네준 설치 창 (beforeinstallprompt)
  var mode = null;
  try { mode = window.matchMedia ? window.matchMedia("(display-mode: standalone)") : null; } catch (e) { /* 무시 */ }

  function standalone() { return !!(mode && mode.matches) || window.navigator.standalone === true; }
  function show(id, on) { var el = document.getElementById(id); if (el) el.classList.toggle("hidden", !on); }
  function draw() {
    var app = standalone();
    show("install-done", app);
    show("install-how", !app);
    show("btn-install", !app && !!asked);
  }
  function press() {
    var ev = asked;
    if (!ev) return;
    asked = null;                // 한 번 받은 설치 창은 한 번만 열 수 있다. 취소하면 브라우저가 나중에 다시 건네준다
    draw();
    try { Promise.resolve(ev.prompt()).catch(function () { /* 무시 */ }); } catch (e) { /* 무시 */ }
  }

  window.addEventListener("beforeinstallprompt", function (ev) {
    ev.preventDefault();         // 브라우저가 먼저 띄우지 않고, 단추를 눌렀을 때만 연다
    asked = ev;
    draw();
  });
  window.addEventListener("appinstalled", function () { asked = null; draw(); });
  if (mode && mode.addEventListener) mode.addEventListener("change", draw);

  function start() {
    var b = document.getElementById("btn-install");
    if (b) b.addEventListener("click", press);
    draw();
  }
  if (document.readyState === "loading") document.addEventListener("DOMContentLoaded", start); else start();
})();
