document.addEventListener("DOMContentLoaded", function() {
    const soundboardContainer = document.getElementById("soundboard");
    const searchInput = document.getElementById("searchInput");
    const filtersContainer = document.getElementById("filters");
    const modeToggleContainer = document.getElementById("modeToggle");
    let combinedData = {}; // Keyed by unit code
    let allUnits = [];    // List of unit codes
    let selectedFactions = new Set();
    let selectedUnitTypes = new Set();
    // Toggle mode: "all", "actions", or "quotes"
    let toggleMode = "all";
    // Volumes in voices.json go up to 120, but browsers cap playback at 1.0
    const MAX_VOLUME = 120;
    const DEFAULT_VOLUME = 100;

    // Load voices.json, units.json, and quotes.json concurrently
    Promise.all([
        fetch("voices.json").then(res => res.json()),
        fetch("units.json").then(res => res.json()),
        fetch("quotes.json").then(res => res.json())
    ])
    .then(([voicesData, unitsData, quotesData]) => {
        // Build combinedData from units.json joined with voices.json and quotes.json
        unitsData.forEach(unitObj => {
            const unitCode = unitObj["Unit Code"];
            combinedData[unitCode] = {
                unitName: unitObj["Unit Name"],
                faction: unitObj["Faction"],
                unitType: unitObj["Unit Type"],
                voices: voicesData[unitCode] || {},
                quotes: quotesData[unitCode] || []
            };
        });
        // For any units in voices.json (or quotes.json) that are not in units.json, add with defaults
        for (const unitCode in voicesData) {
            if (!combinedData.hasOwnProperty(unitCode)) {
                combinedData[unitCode] = {
                    unitName: unitCode,
                    faction: "unknown",
                    unitType: "unknown",
                    voices: voicesData[unitCode],
                    quotes: quotesData[unitCode] || []
                };
            }
        }
        for (const unitCode in quotesData) {
            if (!combinedData.hasOwnProperty(unitCode)) {
                combinedData[unitCode] = {
                    unitName: unitCode,
                    faction: "unknown",
                    unitType: "unknown",
                    voices: voicesData[unitCode] || {},
                    quotes: quotesData[unitCode]
                };
            }
        }
        allUnits = Object.keys(combinedData);

        // Render mode toggles, filters, and the soundboard
        renderModeToggle();
        renderFilters();
        renderSoundboard();
        applyURLParams();
    })
    .catch(error => console.error("Error loading data:", error));

    // Render mode toggle buttons ("All", "Actions", "Quotes")
    function renderModeToggle() {
        modeToggleContainer.innerHTML = "";
        const modes = ["all", "actions", "quotes"];
        modes.forEach(mode => {
            const btn = document.createElement("button");
            btn.textContent = mode.charAt(0).toUpperCase() + mode.slice(1);
            btn.className = "filter-button mode-toggle";
            if (toggleMode === mode) {
                btn.classList.add("active");
            }
            btn.onclick = () => {
                toggleMode = mode;
                // Update active state of mode buttons
                Array.from(modeToggleContainer.children).forEach(child => {
                    child.classList.remove("active");
                });
                btn.classList.add("active");
                renderSoundboard();
            };
            modeToggleContainer.appendChild(btn);
        });
    }

    // Render toggleable filter buttons for Faction and Unit Type
    function renderFilters() {
        const factions = new Set();
        const unitTypes = new Set();
        allUnits.forEach(unitCode => {
            const unitInfo = combinedData[unitCode];
            factions.add(unitInfo.faction);
            unitTypes.add(unitInfo.unitType);
        });

        filtersContainer.innerHTML = "";

        // Faction filters using icons
        const factionDiv = document.createElement("div");
        factionDiv.className = "filter-section";
        factionDiv.innerHTML = "<strong>Faction:</strong> ";
        factions.forEach(faction => {
            const btn = document.createElement("button");
            btn.className = "filter-button faction-filter";
            // Add faction-specific class (e.g., faction-usa)
            btn.classList.add("faction-" + faction.toLowerCase());
            btn.onclick = () => toggleFilter("faction", faction, btn);

            const img = document.createElement("img");
            img.src = `images/faction_${faction.toLowerCase()}.webp`;
            img.alt = faction;
            img.className = "filter-icon";
            btn.appendChild(img);

            factionDiv.appendChild(btn);
        });
        filtersContainer.appendChild(factionDiv);

        // Unit Type filters as text buttons
        const unitTypeDiv = document.createElement("div");
        unitTypeDiv.className = "filter-section";
        unitTypeDiv.innerHTML = "<strong>Unit Type:</strong> ";
        unitTypes.forEach(type => {
            const btn = document.createElement("button");
            btn.textContent = type;
            btn.className = "filter-button unit-type-filter";
            btn.onclick = () => toggleFilter("unitType", type, btn);
            unitTypeDiv.appendChild(btn);
        });
        filtersContainer.appendChild(unitTypeDiv);
    }

    function toggleFilter(filterType, value, button) {
        if (filterType === "faction") {
            if (selectedFactions.has(value)) {
                selectedFactions.delete(value);
                button.classList.remove("active");
            } else {
                selectedFactions.add(value);
                button.classList.add("active");
            }
        } else if (filterType === "unitType") {
            if (selectedUnitTypes.has(value)) {
                selectedUnitTypes.delete(value);
                button.classList.remove("active");
            } else {
                selectedUnitTypes.add(value);
                button.classList.add("active");
            }
        }
        renderSoundboard();
    }

    // Render the soundboard based on current filters, search query, and mode toggle
    function renderSoundboard() {
        soundboardContainer.innerHTML = "";
        const searchQuery = searchInput.value.toLowerCase();

        // Sort unit codes alphabetically by unitName
        const sortedUnitCodes = allUnits.slice().sort((a, b) => {
            const nameA = combinedData[a].unitName.toLowerCase();
            const nameB = combinedData[b].unitName.toLowerCase();
            return nameA.localeCompare(nameB);
        });

        sortedUnitCodes.forEach(unitCode => {
            const unitInfo = combinedData[unitCode];
            let quotesCombined = "";
            if (unitInfo.quotes && unitInfo.quotes.length > 0) {
                quotesCombined = unitInfo.quotes.map(q => q.quote).join(" ");
            }
            const combinedStr = (
                unitInfo.unitName + " " +
                unitInfo.faction + " " +
                unitInfo.unitType + " " +
                quotesCombined
            ).toLowerCase();
        
            // Filter by search query and toggle filters
            if (searchQuery && !combinedStr.includes(searchQuery)) return;
            if (selectedFactions.size > 0 && !selectedFactions.has(unitInfo.faction)) return;
            if (selectedUnitTypes.size > 0 && !selectedUnitTypes.has(unitInfo.unitType)) return;

            // If mode is "quotes", only show units that have quotes
            if (toggleMode === "quotes" && (!unitInfo.quotes || unitInfo.quotes.length === 0)) {
                return;
            }

            // Create unit container
            const unitContainer = document.createElement("div");
            unitContainer.className = "unit";
            unitContainer.classList.add("unit-" + unitInfo.faction.toLowerCase());

            // Add unit icon (from images folder using Unit Code)
            const unitIcon = document.createElement("img");
            unitIcon.src = `images/${unitCode}.webp`;
            unitIcon.alt = unitInfo.unitName;
            unitIcon.className = "unit-icon";
            unitContainer.appendChild(unitIcon);

            // Unit title
            const unitTitle = document.createElement("h2");
            unitTitle.textContent = unitInfo.unitName;
            unitContainer.appendChild(unitTitle);

            // Classification info
            const classificationInfo = document.createElement("p");
            classificationInfo.className = "classification-info";
            classificationInfo.textContent = `Faction: ${unitInfo.faction}, Unit Type: ${unitInfo.unitType}`;
            unitContainer.appendChild(classificationInfo);

            // Render voice actions if mode is "all" or "actions"
            if (toggleMode === "all" || toggleMode === "actions") {
                const voices = unitInfo.voices;
                const mainActions = ["create", "select", "move", "attack"];
                const mainActionsRow = document.createElement("div");
                mainActionsRow.className = "actions-row main-actions-row";
                mainActions.forEach(actionName => {
                    let foundActionKey = null;
                    for (const action in voices) {
                        if (action.toLowerCase() === actionName) {
                            foundActionKey = action;
                            break;
                        }
                    }
                    if (foundActionKey) {
                        const btn = document.createElement("button");
                        btn.className = "action-button";
                        btn.textContent = foundActionKey;
                        btn.setAttribute("data-unit", unitCode);
                        btn.setAttribute("data-action", foundActionKey);
                        btn.addEventListener("click", () =>
                            playRandomSound(unitCode, foundActionKey)
                        );
                        addCopyLinkEvents(btn, () => generateActionLink(unitCode, foundActionKey));
                        mainActionsRow.appendChild(btn);
                    }
                });
                unitContainer.appendChild(mainActionsRow);

                const otherActionsRow = document.createElement("div");
                otherActionsRow.className = "actions-row other-actions-row";
                for (const action in voices) {
                    if (!mainActions.includes(action.toLowerCase())) {
                        const btn = document.createElement("button");
                        btn.className = "action-button";
                        btn.textContent = action;
                        btn.setAttribute("data-unit", unitCode);
                        btn.setAttribute("data-action", action);
                        btn.addEventListener("click", () =>
                            playRandomSound(unitCode, action)
                        );
                        addCopyLinkEvents(btn, () => generateActionLink(unitCode, action));
                        otherActionsRow.appendChild(btn);
                    }
                }
                unitContainer.appendChild(otherActionsRow);
            }

            // Render quotes in one row if mode is "all" or "quotes"
            if (toggleMode === "all" || toggleMode === "quotes") {
                const quotes = unitInfo.quotes;
                if (quotes && quotes.length > 0) {
                    const quotesRow = document.createElement("div");
                    quotesRow.className = "actions-row quotes-row";
                    // Removed quotesRow.style.flexWrap = "nowrap";
                    quotes.forEach(quoteObj => {
                        const btn = document.createElement("button");
                        btn.className = "action-button quote-button";
                        btn.textContent = quoteObj.quote;
                        btn.setAttribute("data-sound-file", quoteObj.file);
                        btn.addEventListener("click", () =>
                            playQuoteSound(quoteObj.file)
                        );
                        addCopyLinkEvents(btn, () => generateQuoteLink(quoteObj.file));
                        quotesRow.appendChild(btn);
                    });
                    unitContainer.appendChild(quotesRow);
                }
            }


            soundboardContainer.appendChild(unitContainer);
        });
    }

    searchInput.addEventListener("input", function() {
        renderSoundboard();
    });

    // --- Link generation ---

    function generateSearchLink() {
        const base = window.location.origin + window.location.pathname;
        const query = searchInput.value.trim();
        if (!query) return base;
        return base + "?q=" + encodeURIComponent(query);
    }

    function generateActionLink(unitCode, action) {
        const base = window.location.origin + window.location.pathname;
        return base + "?unit=" + encodeURIComponent(unitCode)
                   + "&action=" + encodeURIComponent(action);
    }

    function generateQuoteLink(fileName) {
        const base = window.location.origin + window.location.pathname;
        return base + "?sound=" + encodeURIComponent(fileName);
    }

    // --- Clipboard and toast ---

    function copyToClipboard(text) {
        navigator.clipboard.writeText(text).then(() => {
            showToast("Link copied!");
        }).catch(() => {
            showToast("Failed to copy link");
        });
    }

    function showToast(message) {
        const existing = document.querySelector(".toast");
        if (existing) existing.remove();

        const toast = document.createElement("div");
        toast.className = "toast";
        toast.textContent = message;
        document.body.appendChild(toast);

        requestAnimationFrame(() => {
            toast.classList.add("toast-visible");
        });

        setTimeout(() => {
            toast.classList.remove("toast-visible");
            toast.addEventListener("transitionend", () => toast.remove());
        }, 2000);
    }

    // --- Copy-link event binding (right-click + long-press) ---

    function addCopyLinkEvents(button, linkGenerator) {
        button.addEventListener("contextmenu", (e) => {
            e.preventDefault();
            copyToClipboard(linkGenerator());
        });
        let pressTimer = null;
        button.addEventListener("touchstart", () => {
            pressTimer = setTimeout(() => {
                copyToClipboard(linkGenerator());
            }, 600);
        }, { passive: true });
        button.addEventListener("touchend", () => clearTimeout(pressTimer));
        button.addEventListener("touchmove", () => clearTimeout(pressTimer));
    }

    // --- Search copy-link button ---

    const copySearchBtn = document.getElementById("copySearchLink");
    if (copySearchBtn) {
        copySearchBtn.addEventListener("click", () => {
            copyToClipboard(generateSearchLink());
        });
    }

    // --- URL parameter handling (auto-play + search pre-fill) ---

    function applyURLParams() {
        const params = new URLSearchParams(window.location.search);

        const query = params.get("q");
        if (query) {
            searchInput.value = query;
            renderSoundboard();
        }

        const soundFile = params.get("sound");
        if (soundFile) {
            autoPlayQuoteSound(soundFile);
            return;
        }

        const unitCode = params.get("unit");
        const action = params.get("action");
        if (unitCode && action) {
            autoPlayActionSound(unitCode, action);
        }
    }

    function autoPlayQuoteSound(fileName) {
        autoPlay(createAudio(fileName), () => highlightSoundButton(fileName));
    }

    function autoPlayActionSound(unitCode, action) {
        const audio = createActionAudio(unitCode, action);
        if (!audio) return;
        autoPlay(audio, () => highlightActionButton(unitCode, action));
    }

    function autoPlay(audio, highlight) {
        audio.play().catch(() => showPlayPrompt(audio)).then(highlight);
    }

    // --- Highlight helpers ---

    function highlightSoundButton(fileName) {
        const btn = document.querySelector('[data-sound-file="' + fileName + '"]');
        if (btn) {
            btn.classList.add("highlight");
            btn.scrollIntoView({ behavior: "smooth", block: "center" });
            setTimeout(() => btn.classList.remove("highlight"), 2000);
        }
    }

    function highlightActionButton(unitCode, action) {
        const btn = document.querySelector(
            '[data-unit="' + unitCode + '"][data-action="' + action + '"]'
        );
        if (btn) {
            btn.classList.add("highlight");
            btn.scrollIntoView({ behavior: "smooth", block: "center" });
            setTimeout(() => btn.classList.remove("highlight"), 2000);
        }
    }

    // --- Autoplay-blocked fallback ---

    function showPlayPrompt(audio) {
        const existing = document.querySelector(".play-prompt");
        if (existing) existing.remove();

        const overlay = document.createElement("div");
        overlay.className = "play-prompt";
        overlay.textContent = "Tap to play sound";
        overlay.addEventListener("click", () => {
            audio.play();
            overlay.remove();
        });
        document.body.appendChild(overlay);
    }

    // --- Playback ---

    function createAudio(fileName, volume = DEFAULT_VOLUME) {
        const audio = new Audio("sounds/" + fileName + ".wav");
        audio.volume = Math.min(Math.max(volume / MAX_VOLUME, 0), 1);
        return audio;
    }

    // Pick a random sound for a unit's action, or null if it has none
    function createActionAudio(unitCode, action) {
        const unitData = combinedData[unitCode];
        const attributes = unitData && unitData.voices[action];
        if (!attributes || !attributes["Sounds"] || attributes["Sounds"].length === 0) {
            console.error(`No sounds for ${unitCode} - ${action}`);
            return null;
        }
        const sounds = attributes["Sounds"];
        const fileName = sounds[Math.floor(Math.random() * sounds.length)];
        return createAudio(fileName, parseFloat(attributes["Volume"]) || DEFAULT_VOLUME);
    }

    function playRandomSound(unitCode, action) {
        const audio = createActionAudio(unitCode, action);
        if (audio) audio.play().catch(err => console.error("Error playing sound:", err));
    }

    function playQuoteSound(fileName) {
        createAudio(fileName).play().catch(err => console.error("Error playing quote sound:", err));
    }
});