/**
 * Runs after app.js on the builder page and puts a notice in place of the
 * builder if patching can't work here: app.js didn't start, as a browser too
 * old for it stops at its first unknown syntax, or the browser lacks what the
 * worker needs (Array.prototype.at, in Safari since 15.4). Copied into dist/
 * as it is, so it has to stay ES5, for the very browsers it's for.
 */
(function () {
  if (document.documentElement.getAttribute("data-started") && Array.prototype.at) return;
  var notice = document.getElementById("old-browser");
  if (!notice || !notice.parentNode) return;
  var parts = notice.parentNode.children;
  for (var i = 0; i < parts.length; i++) parts[i].style.display = "none";
  notice.removeAttribute("hidden");
  notice.style.display = "";
})();
