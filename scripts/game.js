window.carny = { screens: {} };

carny.game = (function () {
	// Games and High Scores load on first use so each game (potentially a large
	// chunk) is only fetched when the player navigates to it. The script for
	// screen id X lives at scripts/screen.X.js and registers carny.screens[X].
	// The perf build content-hashes any asset over 5 KB, so scripts larger than
	// that are renamed to scripts/screen.X.<hash>.js in dist. asset-manifest.json
	// maps the plain path to the hashed one; we consult it (once, cached) so a
	// large game chunk resolves to its real filename instead of 404-ing. When no
	// manifest is present (unbuilt dev tree, small unhashed scripts) we fall back
	// to the plain path.
	var loading = {},
		manifest,
		menuButton,
		request = 0;

	function loadManifest() {
		if (!manifest) {
			manifest = fetch("asset-manifest.json").then(function (r) {
				return r.ok ? r.json() : {};
			}).catch(function () {
				return {};
			});
		}
		return manifest;
	}

	function loadScreen(screenId) {
		if (carny.screens[screenId]) {
			return Promise.resolve();
		}
		if (!loading[screenId]) {
			loading[screenId] = loadManifest().then(function (map) {
				return new Promise(function (resolve, reject) {
					var path = "scripts/screen." + screenId + ".js",
						s = document.createElement("script");
					s.src = map[path] || path;
					s.onload = resolve;
					s.onerror = function (err) {
						delete loading[screenId];
						reject(err);
					};
					document.head.appendChild(s);
				});
			});
		}
		return loading[screenId];
	}

	function activate(screenId) {
		var active = document.querySelector("#game .screen.active");
		if (active) {
			active.classList.remove("active");
		}
		document.getElementById(screenId).classList.add("active");
	}

	function showScreen(screenId) {
		// Only the latest request may switch screens. A script that arrives
		// after the player picked something else must not take the screen back.
		var token = ++request;
		if (screenId === "main-menu") {
			activate(screenId);
			menuButton.focus();
			return;
		}
		loadScreen(screenId).then(function () {
			if (token !== request) {
				return;
			}
			carny.screens[screenId].run();
			activate(screenId);
		}).catch(function (err) {
			console.error("game: failed to show screen '" + screenId + "'", err);
		});
	}

	function updateBest(state, key) {
		if (state.score <= state.best) { return; }
		state.best = state.score;
		state.record = true;
		try { localStorage.setItem(key, state.best); } catch (e) { /* storage may be unavailable */ }
	}

	function setup() {
		document.getElementById("main-menu").addEventListener("click", function (event) {
			if (event.target.nodeName === "BUTTON") {
				menuButton = event.target;
				showScreen(menuButton.name);
			}
		});
		activate("main-menu");

		// Enter and Space on a focused button belong to the button. The games
		// listen for keys on document and preventDefault() their game keys,
		// which cancels the button's click, so keep those two keys from them
		// while a button has focus. BACK is a game's only control: without
		// this a keyboard player cannot leave.
		document.addEventListener("keydown", function (event) {
			if ((event.key === "Enter" || event.key === " ") && event.target.nodeName === "BUTTON") {
				event.stopPropagation();
			}
		}, true);
	}

	return {
		setup: setup,
		updateBest: updateBest,
		showScreen: showScreen
	};
}());

// Boot. This script is deferred, so the screen elements exist by now.
carny.game.setup();
