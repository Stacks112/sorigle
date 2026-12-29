/* 소리글 휴대폰 앱에서만 쓰는 조각입니다. 앱 틀(Capacitor)이 없으면 아무 일도 하지 않습니다.
   - 파일로 저장하기: 앱 안에서는 내려받기가 되지 않으므로, 파일을 앱의 임시 폴더에 쓰고 공유 창을 엽니다.
   - 뒤로 단추(안드로이드): 열린 메뉴·창·묻기 판을 닫고, 기록 화면에서는 목록으로, 그 밖에는 홈으로, 홈에서는 앱을 뒤로 보냅니다.
   - PDF 로 저장하기: 앱에는 인쇄 창이 없어서 안내만 합니다. */
(function () {
  "use strict";
  var cap = window.Capacitor;
  if (!cap || typeof cap.isNativePlatform !== "function" || !cap.isNativePlatform() || typeof cap.nativePromise !== "function") return;
  function $(id) { return document.getElementById(id); }
  function say(msg) {
    var t = $("toast"), text = $("toast-text"), b = $("toast-btn");
    if (!t || !text) return;
    text.textContent = msg;
    if (b) b.classList.add("hidden");
    t.classList.remove("act"); t.classList.add("show");
    clearTimeout(say._t); say._t = setTimeout(function () { t.classList.remove("show"); }, 3600);
  }
  function base64(blob) {
    return new Promise(function (res, rej) {
      var r = new FileReader();
      r.onload = function () { var s = String(r.result || ""); res(s.slice(s.indexOf(",") + 1)); };
      r.onerror = function () { rej(r.error || new Error("read")); };
      r.readAsDataURL(blob);
    });
  }
  function saveAndShare(url, name) {
    return fetch(url).then(function (r) { return r.blob(); }).then(base64).then(function (data) {
      return cap.nativePromise("Filesystem", "writeFile", { path: name, data: data, directory: "CACHE", recursive: true });
    }).then(function (file) {
      say("공유 창에서 저장할 곳이나 보낼 앱을 골라 주세요.");
      return cap.nativePromise("Share", "share", { title: name, dialogTitle: name, files: [file.uri] });
    });
  }
  // 화면의 '저장' 단추들은 모두 download 속성을 단 링크를 눌러서 파일을 내려받습니다. 그 누름을 가로챕니다.
  document.addEventListener("click", function (e) {
    var a = e.target && e.target.closest ? e.target.closest("a[download]") : null;
    if (!a || !/^blob:/.test(a.href)) return;
    e.preventDefault(); e.stopPropagation();
    var name = a.getAttribute("download") || "sorigul.txt";
    saveAndShare(a.href, name).catch(function (err) {
      var why = String((err && err.message) || err || "");
      if (/cancel/i.test(why)) return;            // 공유 창을 그냥 닫음
      say("파일을 저장하지 못했어요. " + why.slice(0, 80));
    });
    // 화면이 바로 뒤에 띄우는 '다운로드 폴더에 저장했어요' 안내를 바꿉니다
    setTimeout(function () { say("파일을 준비하고 있어요."); }, 0);
  }, true);

  window.print = function () {
    say("앱에서는 PDF 로 저장하기를 아직 쓸 수 없어요. 글 파일이나 문서 파일로 저장해 주세요.");
    try { window.dispatchEvent(new Event("afterprint")); } catch (e) { /* 정리만 못 할 뿐입니다 */ }
  };

  function shown(id) { var el = $(id); return !!el && !el.classList.contains("hidden"); }
  function back() {
    var esc = function () { document.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true })); };
    if (document.querySelector(".menu:not(.hidden), .modal:not(.hidden), .pop:not(.hidden)")) { esc(); return; }      // 메뉴, 창, 그리고 단추 옆에 뜬 판(새 작업, 기록 정보 …)
    if (window.sorigul && window.sorigul.closeAsk && window.sorigul.closeAsk()) return;                      // 화면 위에 겹쳐 있는 묻기 판
    if (document.querySelector(".view:not(.hidden) .selbar:not(.hidden)")) { esc(); return; }              // 내 기록에서 여러 기록을 고르는 중
    if (shown("view-rec") && $("btn-back")) { $("btn-back").click(); return; }
    if (!shown("view-home") && window.sorigul && window.sorigul.home) { window.sorigul.home(); return; }
    cap.nativePromise("App", "minimizeApp", {}).catch(function () { /* 뒤로 보내지 못해도 그대로 둡니다 */ });
  }
  try { cap.nativeCallback("App", "addListener", { eventName: "backButton" }, back); } catch (e) { /* 아이폰에는 뒤로 단추가 없습니다 */ }
  window.sorigulNative = { back: back };
})();
