import { app } from "../../scripts/app.js";
import { api } from "../../scripts/api.js";

app.registerExtension({
    name: "RareTutor.VideoCompare",
    async beforeRegisterNodeDef(nodeType, nodeData, app) {
        if (nodeData.name === "RT_Video_Compare" || nodeData.name === "RTVideoCompare") {
            // Style helper for node colors
            const applyNodeStyle = (node) => {
                if (!node.color) node.color = "#004322"; // header color
                if (!node.bgcolor) node.bgcolor = "#002211"; // body color
            };

            const onConfigure = nodeType.prototype.onConfigure;
            nodeType.prototype.onConfigure = function () {
                if (onConfigure) onConfigure.apply(this, arguments);
                // Reset any runaway size saved in workflow from recursive loop
                if (this.size && (this.size[1] > 850 || this.size[1] < 380)) {
                    this.size[1] = 520;
                }
                if (this.size && (this.size[0] > 1400 || this.size[0] < 480)) {
                    this.size[0] = 640;
                }
                applyNodeStyle(this);
                setTimeout(() => applyNodeStyle(this), 50);
            };

            const onNodeCreated = nodeType.prototype.onNodeCreated;
            nodeType.prototype.onNodeCreated = function () {
                if (onNodeCreated) onNodeCreated.apply(this, arguments);
                applyNodeStyle(this);
                setTimeout(() => applyNodeStyle(this), 50);

                // Set clean default size and reset any runaway dimensions
                if (!this.size || this.size[0] < 500 || this.size[1] < 380 || this.size[1] > 850) {
                    this.size = [640, 520];
                }

                this.rtVideoState = {
                    mode: "slide", // "slide", "click", "side", "diff", "fade"
                    splitPct: 50,
                    activeLayer: "a",
                    isPlaying: true,
                    fps: 24,
                    frameCount: 0,
                    swapped: false,
                    speed: 1.0,
                    loop: true,
                    videoAData: null,
                    videoBData: null,
                };

                // Hoisted interactive controls and functions to prevent Temporal Dead Zone ReferenceErrors
                let playBtn = null;
                let speedSelect = null;
                let scrubber = null;
                let timeLabel = null;
                let domWidget = null;
                let updateTimelineProgress = () => {};
                let pauseVideos = () => {};
                let playVideos = () => {};
                let updateStageFrameLayout = () => {};
                let fitNodeToVideo = () => {};

                const getWidgetTopOffset = (node) => {
                    if (domWidget && domWidget.last_y && domWidget.last_y > 40) {
                        return domWidget.last_y;
                    }
                    let y = 32;
                    if (node.inputs) y += node.inputs.length * 20;
                    if (node.widgets) {
                        for (const w of node.widgets) {
                            if (w === domWidget) break;
                            const wH = (w.computeSize ? w.computeSize(node.size ? node.size[0] : 640)[1] : 24);
                            y += (wH || 24) + 4;
                        }
                    }
                    return Math.max(194, y);
                };

                // Master Container
                const container = document.createElement("div");
                container.className = "rt-video-compare-container";
                const initialH = Math.max(220, (this.size ? this.size[1] : 520) - 208);
                Object.assign(container.style, {
                    boxSizing: "border-box",
                    width: "calc(100% - 16px)",
                    height: `${initialH}px`,
                    minHeight: "220px",
                    margin: "0 auto 10px auto",
                    display: "flex",
                    flexDirection: "column",
                    position: "relative",
                    userSelect: "none",
                    overflow: "hidden",
                    borderRadius: "8px",
                    backgroundColor: "#001a0d",
                    boxShadow: "inset 0 0 0 1px #004322, 0 4px 14px rgba(0, 34, 17, 0.4)",
                    transition: "opacity 0.15s ease, filter 0.15s ease",
                });

                // Shield events from LiteGraph canvas navigation
                const stopEvent = (e) => e.stopPropagation();
                container.addEventListener("pointerdown", stopEvent);
                container.addEventListener("mousedown", stopEvent);
                container.addEventListener("wheel", stopEvent);

                // 1. Video Viewer Stage
                const stage = document.createElement("div");
                Object.assign(stage.style, {
                    position: "relative",
                    flex: "1 1 auto",
                    width: "100%",
                    height: "100%",
                    overflow: "hidden",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    cursor: "ew-resize",
                    backgroundColor: "#0d0d0f",
                });

                // Empty Placeholder
                const emptyPlaceholder = document.createElement("div");
                emptyPlaceholder.innerText = "Connect Video A & B and Run";
                Object.assign(emptyPlaceholder.style, {
                    color: "rgba(255, 255, 255, 0.35)",
                    fontSize: "14px",
                    fontWeight: "500",
                    letterSpacing: "0.5px",
                    textAlign: "center",
                    pointerEvents: "none",
                });
                stage.appendChild(emptyPlaceholder);

                // Video Box Wrapper
                const vidBox = document.createElement("div");
                Object.assign(vidBox.style, {
                    position: "relative",
                    width: "100%",
                    height: "100%",
                    display: "none",
                    alignItems: "center",
                    justifyContent: "center",
                    overflow: "hidden",
                });
                stage.appendChild(vidBox);

                // Stage Frame: Locks video elements and split divider into the EXACT same aspect ratio coordinate space
                const stageFrame = document.createElement("div");
                Object.assign(stageFrame.style, {
                    position: "relative",
                    overflow: "hidden",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    width: "100%",
                    height: "100%",
                });
                vidBox.appendChild(stageFrame);

                // Video B (Underneath / Base Layer)
                const vidB = document.createElement("video");
                vidB.muted = true;
                vidB.playsInline = true;
                vidB.loop = false;
                vidB.autoplay = false;
                Object.assign(vidB.style, {
                    position: "absolute",
                    top: "0",
                    left: "0",
                    width: "100%",
                    height: "100%",
                    objectFit: "fill",
                    pointerEvents: "none",
                });
                stageFrame.appendChild(vidB);

                // Video A (Top Layer / Clipped)
                const vidA = document.createElement("video");
                vidA.muted = true;
                vidA.playsInline = true;
                vidA.loop = false;
                vidA.autoplay = false;
                Object.assign(vidA.style, {
                    position: "absolute",
                    top: "0",
                    left: "0",
                    width: "100%",
                    height: "100%",
                    objectFit: "fill",
                    pointerEvents: "none",
                    clipPath: "inset(0 50% 0 0)",
                });
                stageFrame.appendChild(vidA);

                // Divider Line
                const divider = document.createElement("div");
                Object.assign(divider.style, {
                    position: "absolute",
                    top: "0",
                    bottom: "0",
                    left: "50%",
                    width: "2px",
                    backgroundColor: "#ffffff",
                    boxShadow: "0 0 8px rgba(0, 0, 0, 0.8), 0 0 4px rgba(255, 255, 255, 0.8)",
                    transform: "translateX(-50%)",
                    pointerEvents: "none",
                    zIndex: "10",
                });
                const dividerKnob = document.createElement("div");
                dividerKnob.innerHTML = "&lt;&gt;";
                Object.assign(dividerKnob.style, {
                    position: "absolute",
                    top: "50%",
                    left: "50%",
                    transform: "translate(-50%, -50%)",
                    width: "30px",
                    height: "30px",
                    borderRadius: "50%",
                    backgroundColor: "#202026",
                    color: "#ffffff",
                    border: "2px solid #ffffff",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "center",
                    fontSize: "11px",
                    fontWeight: "bold",
                    boxShadow: "0 2px 10px rgba(0,0,0,0.6)",
                });
                divider.appendChild(dividerKnob);
                stageFrame.appendChild(divider);

                // Badges
                const badgeA = document.createElement("div");
                badgeA.innerText = "A";
                Object.assign(badgeA.style, {
                    position: "absolute",
                    top: "10px",
                    left: "10px",
                    padding: "4px 8px",
                    borderRadius: "4px",
                    backgroundColor: "rgba(10, 10, 14, 0.75)",
                    border: "1px solid rgba(255, 255, 255, 0.2)",
                    color: "#00e5ff",
                    fontSize: "11px",
                    fontWeight: "700",
                    zIndex: "15",
                    backdropFilter: "blur(4px)",
                    pointerEvents: "none",
                });
                stageFrame.appendChild(badgeA);

                const badgeB = document.createElement("div");
                badgeB.innerText = "B";
                Object.assign(badgeB.style, {
                    position: "absolute",
                    top: "10px",
                    right: "10px",
                    padding: "4px 8px",
                    borderRadius: "4px",
                    backgroundColor: "rgba(10, 10, 14, 0.75)",
                    border: "1px solid rgba(255, 255, 255, 0.2)",
                    color: "#ff007f",
                    fontSize: "11px",
                    fontWeight: "700",
                    zIndex: "15",
                    backdropFilter: "blur(4px)",
                    pointerEvents: "none",
                });
                stageFrame.appendChild(badgeB);

                fitNodeToVideo = () => {
                    let w = 0, h = 0;
                    if (vidA.videoWidth && vidA.videoHeight) {
                        w = vidA.videoWidth;
                        h = vidA.videoHeight;
                    } else if (this.rtVideoState.videoAData?.width && this.rtVideoState.videoAData?.height) {
                        w = this.rtVideoState.videoAData.width;
                        h = this.rtVideoState.videoAData.height;
                    } else if (this.rtVideoState.videoBData?.width && this.rtVideoState.videoBData?.height) {
                        w = this.rtVideoState.videoBData.width;
                        h = this.rtVideoState.videoBData.height;
                    }

                    if (!w || !h) return;
                    const aspect = w / h;

                    let targetW = Math.max(540, Math.min(960, (this.size && this.size[0] >= 480) ? this.size[0] : 640));
                    let stageW = targetW - 20;
                    let stageH = Math.round(stageW / aspect);

                    // Hard clamp height to safe screen bounds (max 580px stage)
                    const maxAllowedStageH = 580;
                    if (stageH > maxAllowedStageH) {
                        stageH = maxAllowedStageH;
                        stageW = Math.round(stageH * aspect);
                        targetW = Math.max(500, stageW + 20);
                    }

                    const topOffset = getWidgetTopOffset(this);
                    const containerH = stageH + 64;
                    const totalNodeH = containerH + topOffset + 14;

                    // Recursion breaker: if already within 4px of target, stop
                    if (this.size && Math.abs(this.size[0] - targetW) <= 4 && Math.abs(this.size[1] - totalNodeH) <= 4) {
                        return;
                    }

                    container.style.height = `${containerH}px`;
                    if (this.setSize) {
                        this.setSize([targetW, totalNodeH]);
                    } else {
                        this.size = [targetW, totalNodeH];
                    }
                    this.setDirtyCanvas(true, true);
                    setTimeout(() => updateStageFrameLayout(), 40);
                };

                updateStageFrameLayout = () => {
                    // Use clientWidth / clientHeight (untransformed CSS layout space), NOT getBoundingClientRect()!
                    // getBoundingClientRect() returns viewport-scaled pixels which causes the video to shrink to a tiny stamp when canvas is zoomed.
                    const maxW = vidBox.clientWidth || stage.clientWidth || (this.size ? this.size[0] - 20 : 620);
                    const maxH = vidBox.clientHeight || stage.clientHeight || Math.max(200, (parseInt(container.style.height) || 340) - 64);
                    if (!maxW || !maxH || maxW < 40 || maxH < 40) return;

                    let aspect = 16 / 9;
                    if (vidA.videoWidth && vidA.videoHeight) {
                        aspect = vidA.videoWidth / vidA.videoHeight;
                    } else if (this.rtVideoState.videoAData?.width && this.rtVideoState.videoAData?.height) {
                        aspect = this.rtVideoState.videoAData.width / this.rtVideoState.videoAData.height;
                    } else if (this.rtVideoState.videoBData?.width && this.rtVideoState.videoBData?.height) {
                        aspect = this.rtVideoState.videoBData.width / this.rtVideoState.videoBData.height;
                    }

                    let frameW, frameH;
                    if (maxW / maxH > aspect) {
                        frameH = maxH;
                        frameW = maxH * aspect;
                    } else {
                        frameW = maxW;
                        frameH = maxW / aspect;
                    }

                    stageFrame.style.width = `${Math.floor(frameW)}px`;
                    stageFrame.style.height = `${Math.floor(frameH)}px`;
                };

                vidA.addEventListener("loadedmetadata", () => {
                    updateStageFrameLayout();
                    if (!this._hasAutoFitted) {
                        this._hasAutoFitted = true;
                        fitNodeToVideo();
                    }
                });
                vidB.addEventListener("loadedmetadata", updateStageFrameLayout);
                const stageResizeObserver = new ResizeObserver(() => updateStageFrameLayout());
                stageResizeObserver.observe(vidBox);

                // Responsive node resizing when manually dragged by user
                const onResize = this.onResize;
                this.onResize = function (size) {
                    if (onResize) onResize.apply(this, arguments);
                    if (size && size[1]) {
                        // Prevent runaway vertical expansion
                        if (size[1] > 1000) {
                            size[1] = 520;
                        }
                        const topOffset = getWidgetTopOffset(this);
                        const minAllowedNodeH = topOffset + 220 + 14;
                        if (size[1] < minAllowedNodeH) {
                            size[1] = minAllowedNodeH;
                        }
                        const h = Math.max(220, Math.min(850, Math.round(size[1] - topOffset - 14)));
                        container.style.height = `${h}px`;
                    }
                    updateStageFrameLayout();
                };

                // --- 2. Synchronized Video Transport Engine (60fps Frame-Lock) ---
                let isPlayingState = true;
                let syncRafId = null;

                pauseVideos = () => {
                    isPlayingState = false;
                    this.rtVideoState.isPlaying = false;
                    vidA.pause();
                    vidB.pause();
                    // HARD SYNC: Snap vidB to the exact same frame as vidA on pause
                    vidB.currentTime = vidA.currentTime;
                    if (playBtn) playBtn.innerText = "> Play";
                    updateTimelineProgress();
                };

                playVideos = () => {
                    isPlayingState = true;
                    this.rtVideoState.isPlaying = true;
                    if (playBtn) playBtn.innerText = "|| Pause";
                    // Lock times together before starting
                    vidB.currentTime = vidA.currentTime;
                    const spd = speedSelect ? (parseFloat(speedSelect.value) || 1.0) : 1.0;
                    vidA.playbackRate = spd;
                    vidB.playbackRate = spd;
                    Promise.all([
                        vidA.play().catch(() => {}),
                        vidB.play().catch(() => {})
                    ]);
                };

                // Continuous 60fps Frame-Lock Loop
                const runSyncEngine = () => {
                    if (!container.isConnected && syncRafId) return;
                    if (!vidA.paused && !vidB.paused && vidA.duration && vidB.duration) {
                        const diff = vidA.currentTime - vidB.currentTime;
                        const fps = this.rtVideoState.fps || 24;
                        const oneFrame = 1.0 / fps;
                        const baseSpeed = speedSelect ? (parseFloat(speedSelect.value) || 1.0) : 1.0;

                        // Check if video reached the end to loop synchronously
                        if (vidA.currentTime >= vidA.duration - oneFrame * 0.75) {
                            if (this.rtVideoState.loop) {
                                vidA.currentTime = 0;
                                vidB.currentTime = 0;
                            } else {
                                pauseVideos();
                            }
                        } else if (Math.abs(diff) > oneFrame * 0.35) {
                            // Sub-frame drift: smoothly catch up via micro-speed adjustment (no stuttering)
                            if (Math.abs(diff) < oneFrame * 2.5) {
                                vidB.playbackRate = baseSpeed * (1 + Math.sign(diff) * 0.15);
                            } else {
                                // Larger drift (> 2 frames): hard snap vidB to vidA
                                vidB.currentTime = vidA.currentTime;
                                vidB.playbackRate = baseSpeed;
                            }
                        } else {
                            // Perfect lock: keep playback rates identical
                            if (vidB.playbackRate !== baseSpeed) {
                                vidB.playbackRate = baseSpeed;
                            }
                        }
                    }
                    updateTimelineProgress();
                    syncRafId = requestAnimationFrame(runSyncEngine);
                };
                syncRafId = requestAnimationFrame(runSyncEngine);

                // Clean up when node is removed from canvas
                const onRemoved = this.onRemoved;
                this.onRemoved = function () {
                    if (onRemoved) onRemoved.apply(this, arguments);
                    if (syncRafId) cancelAnimationFrame(syncRafId);
                    vidA.pause();
                    vidB.pause();
                    vidA.src = "";
                    vidB.src = "";
                };

                // Seeking synchronization
                vidA.onseeking = () => { vidB.currentTime = vidA.currentTime; };
                vidA.onseeked = () => { vidB.currentTime = vidA.currentTime; };

                // Synchronous loop fallback
                vidA.onended = () => {
                    if (this.rtVideoState.loop) {
                        vidA.currentTime = 0;
                        vidB.currentTime = 0;
                        if (isPlayingState) {
                            vidA.play().catch(() => {});
                            vidB.play().catch(() => {});
                        }
                    } else {
                        pauseVideos();
                    }
                };

                // 3. Timeline Scrubber Bar (Frame-Accurate)
                const timelineBar = document.createElement("div");
                Object.assign(timelineBar.style, {
                    height: "24px",
                    minHeight: "24px",
                    maxHeight: "24px",
                    display: "flex",
                    alignItems: "center",
                    gap: "8px",
                    padding: "0 8px",
                    backgroundColor: "rgba(0, 34, 17, 0.95)",
                    borderTop: "1px solid rgba(0, 67, 34, 0.5)",
                    zIndex: "20",
                    boxSizing: "border-box",
                    width: "100%",
                    overflow: "hidden",
                });

                scrubber = document.createElement("input");
                scrubber.type = "range";
                scrubber.min = "0";
                scrubber.max = "100";
                scrubber.value = "0";
                scrubber.step = "0.05";
                Object.assign(scrubber.style, {
                    flex: "1",
                    cursor: "pointer",
                    accentColor: "#3182ce",
                    height: "4px",
                });

                scrubber.addEventListener("input", () => {
                    if (vidA.duration) {
                        const fps = this.rtVideoState.fps || 24;
                        const totalFrames = Math.max(1, Math.round(vidA.duration * fps));
                        const frameIdx = Math.round((parseFloat(scrubber.value) / 100) * (totalFrames - 1));
                        const targetTime = (frameIdx / fps) + 0.0002;
                        vidA.currentTime = targetTime;
                        vidB.currentTime = targetTime;
                        updateTimelineProgress();
                    }
                });

                timeLabel = document.createElement("span");
                timeLabel.innerText = "0 / 0 | 00:00";
                Object.assign(timeLabel.style, {
                    fontSize: "11px",
                    fontFamily: "monospace",
                    color: "#81e6d9",
                    whiteSpace: "nowrap",
                });

                updateTimelineProgress = () => {
                    if (!vidA.duration) return;
                    const pct = (vidA.currentTime / vidA.duration) * 100;
                    if (scrubber) scrubber.value = pct;
                    const fps = this.rtVideoState.fps || 24;
                    const currentFrame = Math.floor(vidA.currentTime * fps);
                    const totalFrames = Math.max(1, Math.floor(vidA.duration * fps));
                    const curSec = vidA.currentTime.toFixed(2);
                    if (timeLabel) timeLabel.innerText = `${currentFrame}/${totalFrames} | ${curSec}s`;
                };

                timelineBar.appendChild(scrubber);
                timelineBar.appendChild(timeLabel);

                // 4. Transport Control Bar (Play, Pause, Step, Speed, Fullscreen)
                const controlBar = document.createElement("div");
                Object.assign(controlBar.style, {
                    height: "32px",
                    minHeight: "32px",
                    maxHeight: "32px",
                    display: "flex",
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "0 6px",
                    backgroundColor: "#002b16",
                    borderTop: "1px solid rgba(0, 67, 34, 0.6)",
                    borderRadius: "0 0 7px 7px",
                    zIndex: "20",
                    overflow: "hidden",
                    boxSizing: "border-box",
                    width: "100%",
                });

                // Mode Button Group
                const modeGroup = document.createElement("div");
                Object.assign(modeGroup.style, {
                    display: "flex",
                    alignItems: "center",
                    gap: "3px",
                    flexShrink: "0",
                });

                const modes = [
                    { id: "slide", label: "Slide" },
                    { id: "click", label: "Click" },
                    { id: "side", label: "Side" },
                    { id: "diff", label: "Diff" },
                    { id: "fade", label: "Fade" },
                ];

                const modeButtons = {};
                modes.forEach(m => {
                    const btn = document.createElement("button");
                    btn.innerText = m.label;
                    Object.assign(btn.style, {
                        backgroundColor: m.id === "slide" ? "#2b6cb0" : "transparent",
                        color: m.id === "slide" ? "#ffffff" : "#a0aec0",
                        border: "none",
                        borderRadius: "3px",
                        padding: "2px 6px",
                        fontSize: "10px",
                        fontWeight: "600",
                        cursor: "pointer",
                        outline: "none",
                        whiteSpace: "nowrap",
                        flexShrink: "0",
                    });

                    btn.addEventListener("click", () => {
                        this.rtVideoState.mode = m.id;
                        updateModeUI();
                    });
                    modeGroup.appendChild(btn);
                    modeButtons[m.id] = btn;
                });
                controlBar.appendChild(modeGroup);

                // Playback Actions (Play/Pause, Step Back, Step Forward, Speed, Swap, Fit, Zoom)
                const playbackGroup = document.createElement("div");
                Object.assign(playbackGroup.style, {
                    display: "flex",
                    alignItems: "center",
                    gap: "3px",
                    flexShrink: "0",
                });

                playBtn = document.createElement("button");
                playBtn.innerText = "|| Pause";
                Object.assign(playBtn.style, {
                    backgroundColor: "rgba(255, 255, 255, 0.08)",
                    color: "#ffffff",
                    border: "none",
                    borderRadius: "3px",
                    padding: "2px 6px",
                    fontSize: "10px",
                    fontWeight: "600",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: "0",
                });
                playBtn.addEventListener("click", () => {
                    if (vidA.paused) {
                        playVideos();
                    } else {
                        pauseVideos();
                    }
                });

                // Frame-Accurate Step Function
                const stepFrames = (count) => {
                    pauseVideos();
                    const fps = this.rtVideoState.fps || 24;
                    const oneFrame = 1.0 / fps;
                    const curFrame = Math.round(vidA.currentTime * fps);
                    const totalFrames = Math.max(1, Math.round((vidA.duration || 1) * fps));
                    const targetFrame = Math.max(0, Math.min(totalFrames - 1, curFrame + count));
                    const targetTime = (targetFrame * oneFrame) + 0.0002;

                    vidA.currentTime = targetTime;
                    vidB.currentTime = targetTime;
                    updateTimelineProgress();
                };

                const stepBackBtn = document.createElement("button");
                stepBackBtn.innerText = "< Step";
                const stepFwdBtn = document.createElement("button");
                stepFwdBtn.innerText = "Step >";
                [stepBackBtn, stepFwdBtn].forEach(b => {
                    Object.assign(b.style, {
                        backgroundColor: "rgba(255, 255, 255, 0.06)",
                        color: "#cbd5e0",
                        border: "none",
                        borderRadius: "3px",
                        padding: "2px 5px",
                        fontSize: "10px",
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                        flexShrink: "0",
                    });
                });

                stepBackBtn.addEventListener("click", () => stepFrames(-1));
                stepFwdBtn.addEventListener("click", () => stepFrames(1));

                // Speed Selector
                speedSelect = document.createElement("select");
                ["0.25", "0.5", "1.0", "2.0"].forEach(s => {
                    const opt = document.createElement("option");
                    opt.value = s;
                    opt.innerText = `${s}x`;
                    if (s === "1.0") opt.selected = true;
                    speedSelect.appendChild(opt);
                });
                Object.assign(speedSelect.style, {
                    backgroundColor: "rgba(255, 255, 255, 0.08)",
                    color: "#cbd5e0",
                    border: "none",
                    borderRadius: "3px",
                    padding: "1px 2px",
                    height: "20px",
                    fontSize: "10px",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: "0",
                });
                speedSelect.addEventListener("change", () => {
                    const spd = parseFloat(speedSelect.value);
                    vidA.playbackRate = spd;
                    vidB.playbackRate = spd;
                });

                // Swap A <-> B Button
                const swapBtn = document.createElement("button");
                swapBtn.innerText = "Swap";
                Object.assign(swapBtn.style, {
                    backgroundColor: "rgba(255, 255, 255, 0.06)",
                    color: "#cbd5e0",
                    border: "none",
                    borderRadius: "3px",
                    padding: "2px 5px",
                    fontSize: "10px",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: "0",
                });
                swapBtn.addEventListener("click", () => {
                    this.rtVideoState.swapped = !this.rtVideoState.swapped;
                    renderActiveVideos();
                });

                // Auto-Fit Node Button (Snaps node window to exact video dimensions)
                const fitBtn = document.createElement("button");
                fitBtn.innerText = "Fit";
                Object.assign(fitBtn.style, {
                    backgroundColor: "rgba(255, 255, 255, 0.08)",
                    color: "#81e6d9",
                    border: "1px solid rgba(129, 230, 217, 0.3)",
                    borderRadius: "3px",
                    padding: "2px 5px",
                    fontSize: "10px",
                    fontWeight: "600",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: "0",
                });
                fitBtn.title = "Auto-fit node window to exact video aspect ratio (no black bars)";
                fitBtn.addEventListener("click", () => fitNodeToVideo());

                // Fullscreen Modal Button
                const expandBtn = document.createElement("button");
                expandBtn.innerText = "Zoom";
                Object.assign(expandBtn.style, {
                    backgroundColor: "rgba(255, 255, 255, 0.08)",
                    color: "#ffffff",
                    border: "1px solid rgba(255, 255, 255, 0.15)",
                    borderRadius: "3px",
                    padding: "2px 6px",
                    fontSize: "10px",
                    fontWeight: "600",
                    cursor: "pointer",
                    whiteSpace: "nowrap",
                    flexShrink: "0",
                });
                expandBtn.addEventListener("click", () => openFullscreenModal());

                playbackGroup.appendChild(playBtn);
                playbackGroup.appendChild(stepBackBtn);
                playbackGroup.appendChild(stepFwdBtn);
                playbackGroup.appendChild(speedSelect);
                playbackGroup.appendChild(swapBtn);
                playbackGroup.appendChild(fitBtn);
                playbackGroup.appendChild(expandBtn);

                controlBar.appendChild(playbackGroup);

                container.appendChild(stage);
                container.appendChild(timelineBar);
                container.appendChild(controlBar);

                domWidget = this.addDOMWidget("rt_video_compare_widget", "div", container, {
                    serialize: false,
                    hideOnZoom: false,
                });
                domWidget.computeSize = (width) => {
                    const h = parseInt(container.style.height) || container.offsetHeight || 340;
                    return [width, h];
                };

                // Sync disabled / muted / bypass / collapsed state with visual dimming and paused playback
                const syncDisabledState = (node) => {
                    const isMutedOrBypassed = node.mode === 2 || node.mode === 4;
                    const isCollapsed = !!(node.flags && node.flags.collapsed);

                    if (isCollapsed) {
                        if (container.style.display !== "none") {
                            container.style.display = "none";
                        }
                    } else {
                        if (container.style.display !== "flex") {
                            container.style.display = "flex";
                        }
                        if (isMutedOrBypassed) {
                            if (container.style.opacity !== "0.35") {
                                container.style.opacity = "0.35";
                                container.style.pointerEvents = "none";
                                container.style.filter = "grayscale(90%) brightness(0.65)";
                                pauseVideos();
                            }
                        } else {
                            if (container.style.opacity !== "1") {
                                container.style.opacity = "1";
                                container.style.pointerEvents = "auto";
                                container.style.filter = "none";
                            }
                        }
                    }
                };

                const onModeChange = this.onModeChange;
                this.onModeChange = function (mode) {
                    if (onModeChange) onModeChange.apply(this, arguments);
                    syncDisabledState(this);
                };

                const onDrawForeground = this.onDrawForeground;
                this.onDrawForeground = function (ctx) {
                    if (onDrawForeground) onDrawForeground.apply(this, arguments);
                    syncDisabledState(this);

                    // Keep container height precisely aligned within node boundaries
                    if (this.size && this.size[1]) {
                        const topOffset = getWidgetTopOffset(this);
                        const expectedH = Math.max(220, Math.round(this.size[1] - topOffset - 14));
                        const currentH = parseInt(container.style.height) || 0;
                        if (Math.abs(currentH - expectedH) > 4) {
                            container.style.height = `${expectedH}px`;
                            updateStageFrameLayout();
                        }
                    }
                };

                // --- 5. Interactive Wipe Slider Logic ---
                let isDragging = false;

                const updateSplit = (clientX) => {
                    const rect = stageFrame.getBoundingClientRect();
                    if (!rect.width) return;
                    let pct = ((clientX - rect.left) / rect.width) * 100;
                    pct = Math.max(0, Math.min(100, pct));
                    this.rtVideoState.splitPct = pct;

                    if (this.rtVideoState.mode === "slide") {
                        vidA.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
                        divider.style.left = `${pct}%`;
                    } else if (this.rtVideoState.mode === "fade") {
                        vidA.style.opacity = (100 - pct) / 100;
                    }
                };

                stage.addEventListener("pointerdown", (e) => {
                    if (this.rtVideoState.mode === "click") {
                        this.rtVideoState.activeLayer = this.rtVideoState.activeLayer === "a" ? "b" : "a";
                        applyClickMode();
                        return;
                    }
                    isDragging = true;
                    updateSplit(e.clientX);
                });

                window.addEventListener("pointermove", (e) => {
                    if (!isDragging) return;
                    updateSplit(e.clientX);
                });

                window.addEventListener("pointerup", () => {
                    isDragging = false;
                });

                stage.addEventListener("pointermove", (e) => {
                    if (this.rtVideoState.mode === "slide" && !isDragging) {
                        updateSplit(e.clientX);
                    }
                });

                const applyClickMode = () => {
                    if (this.rtVideoState.activeLayer === "a") {
                        vidA.style.opacity = "1";
                        badgeA.style.display = "block";
                        badgeB.style.display = "none";
                    } else {
                        vidA.style.opacity = "0";
                        badgeA.style.display = "none";
                        badgeB.style.display = "block";
                    }
                };

                const updateModeUI = () => {
                    const m = this.rtVideoState.mode;

                    Object.keys(modeButtons).forEach(k => {
                        const active = k === m;
                        modeButtons[k].style.backgroundColor = active ? "#2b6cb0" : "transparent";
                        modeButtons[k].style.color = active ? "#ffffff" : "#a0aec0";
                    });

                    vidA.style.display = "block";
                    vidB.style.display = "block";
                    vidA.style.opacity = "1";
                    vidB.style.opacity = "1";
                    vidA.style.mixBlendMode = "normal";
                    vidA.style.clipPath = "none";
                    divider.style.display = "none";
                    vidBox.style.flexDirection = "row";
                    vidA.style.position = "absolute";
                    vidB.style.position = "absolute";
                    vidA.style.width = "100%";
                    vidB.style.width = "100%";
                    vidA.style.height = "100%";
                    vidB.style.height = "100%";
                    vidA.style.left = "0";
                    vidB.style.left = "0";
                    vidA.style.top = "0";
                    vidB.style.top = "0";
                    stage.style.cursor = "default";
                    badgeA.style.display = "block";
                    badgeB.style.display = "block";

                    if (m === "slide") {
                        divider.style.display = "block";
                        stage.style.cursor = "ew-resize";
                        const sfRect = stageFrame.getBoundingClientRect();
                        updateSplit(sfRect.left + sfRect.width * (this.rtVideoState.splitPct / 100));
                    } else if (m === "click") {
                        stage.style.cursor = "pointer";
                        applyClickMode();
                    } else if (m === "side") {
                        vidBox.style.display = "flex";
                        vidBox.style.flexDirection = "row";
                        vidA.style.position = "relative";
                        vidB.style.position = "relative";
                        vidA.style.width = "50%";
                        vidB.style.width = "50%";
                    } else if (m === "diff") {
                        vidA.style.mixBlendMode = "difference";
                        vidA.style.clipPath = "none";
                    } else if (m === "fade") {
                        stage.style.cursor = "ew-resize";
                        vidA.style.opacity = (100 - this.rtVideoState.splitPct) / 100;
                    }
                };

                const renderActiveVideos = () => {
                    const state = this.rtVideoState;
                    const dataA = state.swapped ? state.videoBData : state.videoAData;
                    const dataB = state.swapped ? state.videoAData : state.videoBData;

                    if (!dataA || !dataB) {
                        emptyPlaceholder.style.display = "block";
                        vidBox.style.display = "none";
                        return;
                    }

                    emptyPlaceholder.style.display = "none";
                    vidBox.style.display = "flex";
                    setTimeout(() => updateStageFrameLayout(), 20);

                    const urlA = api.apiURL(`/view?filename=${encodeURIComponent(dataA.filename)}&type=${dataA.type}&subfolder=${dataA.subfolder || ""}`);
                    const urlB = api.apiURL(`/view?filename=${encodeURIComponent(dataB.filename)}&type=${dataB.type}&subfolder=${dataB.subfolder || ""}`);

                    // Synchronized Dual-Buffer Gate: Both videos must be ready before playback starts together
                    let canPlayA = false;
                    let canPlayB = false;
                    let hasStartedPlayback = false;

                    const startBothWhenReady = () => {
                        if (hasStartedPlayback) return;
                        if (canPlayA && canPlayB) {
                            hasStartedPlayback = true;
                            updateStageFrameLayout();
                            vidA.currentTime = 0;
                            vidB.currentTime = 0;
                            if (this.rtVideoState.isPlaying) {
                                playVideos();
                            } else {
                                pauseVideos();
                            }
                        }
                    };

                    vidA.oncanplay = () => {
                        canPlayA = true;
                        startBothWhenReady();
                    };
                    vidB.oncanplay = () => {
                        canPlayB = true;
                        startBothWhenReady();
                    };

                    vidA.src = urlA;
                    vidB.src = urlB;
                    vidA.load();
                    vidB.load();

                    if (vidA.readyState >= 3) canPlayA = true;
                    if (vidB.readyState >= 3) canPlayB = true;
                    startBothWhenReady();

                    // Fallback timeout to guarantee playback starts even if browser cache swallows canplay
                    setTimeout(() => {
                        if (!hasStartedPlayback) {
                            canPlayA = true;
                            canPlayB = true;
                            startBothWhenReady();
                        }
                    }, 350);

                    const labelTextA = state.swapped ? "B" : "A";
                    const labelTextB = state.swapped ? "A" : "B";
                    badgeA.innerText = `${labelTextA} (${dataA.width || ""}x${dataA.height || ""})`;
                    badgeB.innerText = `${labelTextB} (${dataB.width || ""}x${dataB.height || ""})`;

                    updateModeUI();

                    const currentVideoId = `${dataA.filename}_${dataA.width || 0}x${dataA.height || 0}`;
                    if (this._lastFittedVideo !== currentVideoId) {
                        this._lastFittedVideo = currentVideoId;
                        setTimeout(() => fitNodeToVideo(), 80);
                    }
                };

                // --- 6. Fullscreen Modal Lightbox ---
                const openFullscreenModal = () => {
                    const modal = document.createElement("div");
                    Object.assign(modal.style, {
                        position: "fixed",
                        top: "0",
                        left: "0",
                        width: "100vw",
                        height: "100vh",
                        backgroundColor: "rgba(5, 5, 8, 0.96)",
                        backdropFilter: "blur(10px)",
                        zIndex: "99999",
                        display: "flex",
                        flexDirection: "column",
                        userSelect: "none",
                    });

                    // Header
                    const modalHeader = document.createElement("div");
                    Object.assign(modalHeader.style, {
                        height: "48px",
                        padding: "0 20px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        backgroundColor: "#16161c",
                        borderBottom: "1px solid rgba(255, 255, 255, 0.1)",
                        zIndex: "100",
                    });
                    const modalLeft = document.createElement("div");
                    Object.assign(modalLeft.style, {
                        display: "flex",
                        alignItems: "center",
                        gap: "16px",
                    });
                    const modalTitle = document.createElement("div");
                    modalTitle.innerText = "RT Video Compare (Full Resolution Inspection)";
                    Object.assign(modalTitle.style, {
                        color: "#ffffff",
                        fontSize: "14px",
                        fontWeight: "600",
                    });
                    modalLeft.appendChild(modalTitle);

                    // Mode Switcher in Modal
                    const mModeGroup = document.createElement("div");
                    Object.assign(mModeGroup.style, {
                        display: "flex",
                        gap: "4px",
                    });
                    const mModes = [
                        { id: "slide", label: "Slide" },
                        { id: "click", label: "Click" },
                        { id: "side", label: "Side" },
                        { id: "diff", label: "Diff" },
                        { id: "fade", label: "Fade" },
                    ];
                    let currentModalMode = this.rtVideoState.mode || "slide";
                    let modalActiveLayer = "a";
                    const mModeBtns = {};

                    mModes.forEach(m => {
                        const btn = document.createElement("button");
                        btn.innerText = m.label;
                        Object.assign(btn.style, {
                            backgroundColor: m.id === currentModalMode ? "#2b6cb0" : "rgba(255, 255, 255, 0.06)",
                            color: m.id === currentModalMode ? "#ffffff" : "#a0aec0",
                            border: "none",
                            borderRadius: "4px",
                            padding: "4px 10px",
                            fontSize: "11px",
                            fontWeight: "600",
                            cursor: "pointer",
                        });
                        btn.addEventListener("click", () => {
                            currentModalMode = m.id;
                            updateModalModeUI();
                        });
                        mModeBtns[m.id] = btn;
                        mModeGroup.appendChild(btn);
                    });
                    modalLeft.appendChild(mModeGroup);
                    modalHeader.appendChild(modalLeft);

                    const closeBtn = document.createElement("button");
                    closeBtn.innerText = "Close (Esc)";
                    Object.assign(closeBtn.style, {
                        backgroundColor: "#e53e3e",
                        color: "#ffffff",
                        border: "none",
                        borderRadius: "4px",
                        padding: "6px 14px",
                        fontSize: "12px",
                        fontWeight: "600",
                        cursor: "pointer",
                    });
                    modalHeader.appendChild(closeBtn);

                    // Body
                    const modalBody = document.createElement("div");
                    Object.assign(modalBody.style, {
                        flex: "1",
                        position: "relative",
                        overflow: "hidden",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        backgroundColor: "#07070a",
                        cursor: "ew-resize",
                    });

                    // Video Frame: Locks video elements and split divider into the EXACT same coordinate space
                    const mVideoFrame = document.createElement("div");
                    Object.assign(mVideoFrame.style, {
                        position: "relative",
                        overflow: "hidden",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        boxShadow: "0 8px 32px rgba(0, 0, 0, 0.95), 0 0 0 1px rgba(255, 255, 255, 0.12)",
                        backgroundColor: "#000000",
                    });
                    modalBody.appendChild(mVideoFrame);

                    const mVidB = document.createElement("video");
                    mVidB.src = vidB.src;
                    mVidB.muted = true;
                    mVidB.loop = false;
                    mVidB.playsInline = true;
                    Object.assign(mVidB.style, {
                        position: "absolute",
                        top: "0",
                        left: "0",
                        width: "100%",
                        height: "100%",
                        objectFit: "fill",
                        pointerEvents: "none",
                    });

                    const mVidA = document.createElement("video");
                    mVidA.src = vidA.src;
                    mVidA.muted = true;
                    mVidA.loop = false;
                    mVidA.playsInline = true;
                    Object.assign(mVidA.style, {
                        position: "absolute",
                        top: "0",
                        left: "0",
                        width: "100%",
                        height: "100%",
                        objectFit: "fill",
                        pointerEvents: "none",
                        clipPath: "inset(0 50% 0 0)",
                    });

                    const mDivider = document.createElement("div");
                    Object.assign(mDivider.style, {
                        position: "absolute",
                        top: "0",
                        bottom: "0",
                        left: "50%",
                        width: "2px",
                        backgroundColor: "#ffffff",
                        boxShadow: "0 0 8px rgba(0, 0, 0, 0.9), 0 0 4px #ffffff",
                        transform: "translateX(-50%)",
                        pointerEvents: "none",
                        zIndex: "10",
                    });

                    const mDividerKnob = document.createElement("div");
                    mDividerKnob.innerHTML = "&lt;&gt;";
                    Object.assign(mDividerKnob.style, {
                        position: "absolute",
                        top: "50%",
                        left: "50%",
                        transform: "translate(-50%, -50%)",
                        width: "28px",
                        height: "28px",
                        borderRadius: "50%",
                        backgroundColor: "#202026",
                        color: "#ffffff",
                        border: "2px solid #ffffff",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "center",
                        fontSize: "11px",
                        fontWeight: "bold",
                        boxShadow: "0 2px 10px rgba(0,0,0,0.7)",
                    });
                    mDivider.appendChild(mDividerKnob);

                    mVideoFrame.appendChild(mVidB);
                    mVideoFrame.appendChild(mVidA);
                    mVideoFrame.appendChild(mDivider);

                    // Badges inside mVideoFrame
                    const mBadgeA = document.createElement("div");
                    mBadgeA.innerText = badgeA.innerText || "A";
                    Object.assign(mBadgeA.style, {
                        position: "absolute",
                        top: "12px",
                        left: "12px",
                        padding: "4px 8px",
                        borderRadius: "4px",
                        backgroundColor: "rgba(10, 10, 14, 0.8)",
                        border: "1px solid rgba(255, 255, 255, 0.2)",
                        color: "#00e5ff",
                        fontSize: "11px",
                        fontWeight: "700",
                        zIndex: "15",
                        backdropFilter: "blur(4px)",
                        pointerEvents: "none",
                    });
                    mVideoFrame.appendChild(mBadgeA);

                    const mBadgeB = document.createElement("div");
                    mBadgeB.innerText = badgeB.innerText || "B";
                    Object.assign(mBadgeB.style, {
                        position: "absolute",
                        top: "12px",
                        right: "12px",
                        padding: "4px 8px",
                        borderRadius: "4px",
                        backgroundColor: "rgba(10, 10, 14, 0.8)",
                        border: "1px solid rgba(255, 255, 255, 0.2)",
                        color: "#ff007f",
                        fontSize: "11px",
                        fontWeight: "700",
                        zIndex: "15",
                        backdropFilter: "blur(4px)",
                        pointerEvents: "none",
                    });
                    mVideoFrame.appendChild(mBadgeB);

                    // Frame layout calculation preserving exact video aspect ratio
                    const updateModalFrameLayout = () => {
                        const mRect = modalBody.getBoundingClientRect();
                        if (!mRect.width || !mRect.height) return;

                        let aspect = 16 / 9;
                        if (mVidA.videoWidth && mVidA.videoHeight) {
                            aspect = mVidA.videoWidth / mVidA.videoHeight;
                        } else if (vidA.videoWidth && vidA.videoHeight) {
                            aspect = vidA.videoWidth / vidA.videoHeight;
                        } else if (this.rtVideoState.videoAData?.width && this.rtVideoState.videoAData?.height) {
                            aspect = this.rtVideoState.videoAData.width / this.rtVideoState.videoAData.height;
                        }

                        const maxW = Math.max(100, mRect.width - 32);
                        const maxH = Math.max(100, mRect.height - 32);

                        let frameW, frameH;
                        if (maxW / maxH > aspect) {
                            frameH = maxH;
                            frameW = maxH * aspect;
                        } else {
                            frameW = maxW;
                            frameH = maxW / aspect;
                        }

                        mVideoFrame.style.width = `${Math.floor(frameW)}px`;
                        mVideoFrame.style.height = `${Math.floor(frameH)}px`;
                    };

                    mVidA.addEventListener("loadedmetadata", updateModalFrameLayout);
                    mVidB.addEventListener("loadedmetadata", updateModalFrameLayout);
                    const mResizeObserver = new ResizeObserver(() => updateModalFrameLayout());
                    mResizeObserver.observe(modalBody);

                    let modalSplitPct = this.rtVideoState.splitPct !== undefined ? this.rtVideoState.splitPct : 50;

                    const updateModalSplit = (clientX) => {
                        const rect = mVideoFrame.getBoundingClientRect();
                        if (!rect.width) return;
                        let pct = ((clientX - rect.left) / rect.width) * 100;
                        pct = Math.max(0, Math.min(100, pct));
                        modalSplitPct = pct;
                        this.rtVideoState.splitPct = pct;

                        if (currentModalMode === "slide") {
                            mVidA.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
                            mDivider.style.left = `${pct}%`;
                            vidA.style.clipPath = `inset(0 ${100 - pct}% 0 0)`;
                            divider.style.left = `${pct}%`;
                        } else if (currentModalMode === "fade") {
                            mVidA.style.opacity = (100 - pct) / 100;
                            vidA.style.opacity = (100 - pct) / 100;
                        }
                    };

                    const applyModalClick = () => {
                        if (modalActiveLayer === "a") {
                            mVidA.style.opacity = "1";
                            mBadgeA.style.display = "block";
                            mBadgeB.style.display = "none";
                        } else {
                            mVidA.style.opacity = "0";
                            mBadgeA.style.display = "none";
                            mBadgeB.style.display = "block";
                        }
                    };

                    const updateModalModeUI = () => {
                        Object.keys(mModeBtns).forEach(k => {
                            const active = k === currentModalMode;
                            mModeBtns[k].style.backgroundColor = active ? "#2b6cb0" : "rgba(255, 255, 255, 0.06)";
                            mModeBtns[k].style.color = active ? "#ffffff" : "#a0aec0";
                        });

                        mVidA.style.display = "block";
                        mVidB.style.display = "block";
                        mVidA.style.opacity = "1";
                        mVidB.style.opacity = "1";
                        mVidA.style.mixBlendMode = "normal";
                        mVidA.style.clipPath = "none";
                        mDivider.style.display = "none";
                        mVideoFrame.style.display = "flex";
                        mVideoFrame.style.flexDirection = "row";
                        mVidA.style.position = "absolute";
                        mVidB.style.position = "absolute";
                        mVidA.style.width = "100%";
                        mVidA.style.height = "100%";
                        mVidB.style.width = "100%";
                        mVidB.style.height = "100%";
                        mVidA.style.left = "0";
                        mVidB.style.left = "0";
                        mVidA.style.top = "0";
                        mVidB.style.top = "0";
                        modalBody.style.cursor = "default";
                        mBadgeA.style.display = "block";
                        mBadgeB.style.display = "block";

                        if (currentModalMode === "slide") {
                            mDivider.style.display = "block";
                            modalBody.style.cursor = "ew-resize";
                            mVidA.style.clipPath = `inset(0 ${100 - modalSplitPct}% 0 0)`;
                            mDivider.style.left = `${modalSplitPct}%`;
                        } else if (currentModalMode === "click") {
                            modalBody.style.cursor = "pointer";
                            applyModalClick();
                        } else if (currentModalMode === "side") {
                            mVidA.style.position = "relative";
                            mVidB.style.position = "relative";
                            mVidA.style.width = "50%";
                            mVidB.style.width = "50%";
                        } else if (currentModalMode === "diff") {
                            mVidA.style.mixBlendMode = "difference";
                            mVidA.style.clipPath = "none";
                        } else if (currentModalMode === "fade") {
                            modalBody.style.cursor = "ew-resize";
                            mVidA.style.opacity = (100 - modalSplitPct) / 100;
                        }
                    };

                    let mDragging = false;
                    modalBody.addEventListener("pointerdown", (e) => {
                        if (currentModalMode === "click") {
                            modalActiveLayer = modalActiveLayer === "a" ? "b" : "a";
                            applyModalClick();
                            return;
                        }
                        mDragging = true;
                        updateModalSplit(e.clientX);
                    });
                    window.addEventListener("pointermove", (e) => {
                        if (mDragging) updateModalSplit(e.clientX);
                    });
                    window.addEventListener("pointerup", () => {
                        mDragging = false;
                    });
                    modalBody.addEventListener("pointermove", (e) => {
                        if (currentModalMode === "slide" && !mDragging) {
                            updateModalSplit(e.clientX);
                        }
                    });

                    // Footer Timeline Controls
                    const modalFooter = document.createElement("div");
                    Object.assign(modalFooter.style, {
                        height: "44px",
                        padding: "0 20px",
                        display: "flex",
                        alignItems: "center",
                        justifyContent: "space-between",
                        backgroundColor: "#16161c",
                        borderTop: "1px solid rgba(255, 255, 255, 0.1)",
                        gap: "12px",
                        zIndex: "100",
                    });

                    const mPlayBtn = document.createElement("button");
                    mPlayBtn.innerText = vidA.paused ? "▶ Play" : "⏸ Pause";
                    Object.assign(mPlayBtn.style, {
                        backgroundColor: "#2b6cb0",
                        color: "#ffffff",
                        border: "none",
                        borderRadius: "4px",
                        padding: "5px 12px",
                        fontSize: "12px",
                        fontWeight: "600",
                        cursor: "pointer",
                        whiteSpace: "nowrap",
                    });

                    const toggleModalPlay = () => {
                        if (mVidA.paused) {
                            mVidB.currentTime = mVidA.currentTime;
                            mVidA.play().catch(() => {});
                            mVidB.play().catch(() => {});
                            mPlayBtn.innerText = "⏸ Pause";
                        } else {
                            mVidA.pause();
                            mVidB.pause();
                            mVidB.currentTime = mVidA.currentTime; // Hard sync on pause
                            mPlayBtn.innerText = "▶ Play";
                        }
                    };

                    mVidA.onended = () => {
                        mVidA.currentTime = 0;
                        mVidB.currentTime = 0;
                        if (!mVidA.paused) {
                            mVidA.play().catch(() => {});
                            mVidB.play().catch(() => {});
                        }
                    };
                    mPlayBtn.addEventListener("click", toggleModalPlay);

                    const mScrubber = document.createElement("input");
                    mScrubber.type = "range";
                    mScrubber.min = "0";
                    mScrubber.max = "100";
                    mScrubber.value = "0";
                    mScrubber.step = "0.1";
                    Object.assign(mScrubber.style, {
                        flex: "1",
                        cursor: "pointer",
                        accentColor: "#3182ce",
                        height: "4px",
                    });
                    mScrubber.addEventListener("input", () => {
                        if (mVidA.duration) {
                            const targetTime = (parseFloat(mScrubber.value) / 100) * mVidA.duration;
                            mVidA.currentTime = targetTime;
                            mVidB.currentTime = targetTime;
                            vidA.currentTime = targetTime;
                            vidB.currentTime = targetTime;
                        }
                    });

                    const mTimeLabel = document.createElement("span");
                    mTimeLabel.innerText = "0 / 0 | 00:00";
                    Object.assign(mTimeLabel.style, {
                        fontSize: "11px",
                        fontFamily: "monospace",
                        color: "#81e6d9",
                        whiteSpace: "nowrap",
                    });

                    mVidA.ontimeupdate = () => {
                        if (Math.abs(mVidA.currentTime - mVidB.currentTime) > 0.04) {
                            mVidB.currentTime = mVidA.currentTime;
                        }
                        if (mVidA.duration) {
                            const pct = (mVidA.currentTime / mVidA.duration) * 100;
                            mScrubber.value = pct;
                            const fps = this.rtVideoState.fps || 24;
                            const currentFrame = Math.floor(mVidA.currentTime * fps);
                            const totalFrames = Math.max(1, Math.floor(mVidA.duration * fps));
                            const curSec = mVidA.currentTime.toFixed(2);
                            mTimeLabel.innerText = `${currentFrame}/${totalFrames} | ${curSec}s`;
                        }
                    };

                    modalFooter.appendChild(mPlayBtn);
                    modalFooter.appendChild(mScrubber);
                    modalFooter.appendChild(mTimeLabel);

                    // Synchronize modal videos with current node state
                    mVidA.currentTime = vidA.currentTime || 0;
                    mVidB.currentTime = vidA.currentTime || 0;
                    const spd = parseFloat(speedSelect.value) || 1.0;
                    mVidA.playbackRate = spd;
                    mVidB.playbackRate = spd;
                    if (!vidA.paused) {
                        mVidA.play().catch(() => {});
                        mVidB.play().catch(() => {});
                        mPlayBtn.innerText = "⏸ Pause";
                    } else {
                        mVidA.pause();
                        mVidB.pause();
                        mPlayBtn.innerText = "▶ Play";
                    }

                    // Keyboard shortcuts: Space to play/pause, Left/Right arrow to step, Esc to close
                    const onKeyDown = (e) => {
                        if (e.key === "Escape") {
                            closeModal();
                        } else if (e.key === " " || e.code === "Space") {
                            e.preventDefault();
                            toggleModalPlay();
                        } else if (e.key === "ArrowLeft") {
                            e.preventDefault();
                            const step = 1 / (this.rtVideoState.fps || 24);
                            mVidA.currentTime = Math.max(0, mVidA.currentTime - step);
                            mVidB.currentTime = mVidA.currentTime;
                        } else if (e.key === "ArrowRight") {
                            e.preventDefault();
                            const step = 1 / (this.rtVideoState.fps || 24);
                            mVidA.currentTime = Math.min(mVidA.duration || 9999, mVidA.currentTime + step);
                            mVidB.currentTime = mVidA.currentTime;
                        }
                    };
                    window.addEventListener("keydown", onKeyDown);

                    const closeModal = () => {
                        vidA.currentTime = mVidA.currentTime;
                        vidB.currentTime = mVidA.currentTime;
                        if (mVidA.paused) vidA.pause(); else vidA.play().catch(() => {});

                        mVidA.pause();
                        mVidB.pause();
                        mVidA.src = "";
                        mVidB.src = "";
                        mResizeObserver.disconnect();
                        window.removeEventListener("keydown", onKeyDown);
                        if (modal.parentNode) document.body.removeChild(modal);
                    };
                    closeBtn.addEventListener("click", closeModal);

                    modal.appendChild(modalHeader);
                    modal.appendChild(modalBody);
                    modal.appendChild(modalFooter);
                    document.body.appendChild(modal);

                    updateModalFrameLayout();
                    updateModalModeUI();
                };

                // Store update handle on node instance
                this.updateVideos = (dataA, dataB, fps, mode) => {
                    this.rtVideoState.videoAData = dataA;
                    this.rtVideoState.videoBData = dataB;
                    if (fps) this.rtVideoState.fps = fps;
                    if (mode) {
                        const modeMap = {
                            "Slide (Wipe)": "slide",
                            "Click (Toggle)": "click",
                            "Side-by-Side": "side",
                            "Difference": "diff",
                            "Fade (Dissolve)": "fade",
                        };
                        this.rtVideoState.mode = modeMap[mode] || "slide";
                    }
                    renderActiveVideos();
                    this.setDirtyCanvas(true, true);
                };
            };

            // Helper: ComfyUI wraps all ui values in arrays — unwrap if needed
            const unwrap = (v) => (Array.isArray(v) ? v[0] : v);

            const onExecuted = nodeType.prototype.onExecuted;
            nodeType.prototype.onExecuted = function (message) {
                if (onExecuted) onExecuted.apply(this, arguments);
                const data = (message && message.video_a) ? message : (message && message.ui ? message.ui : null);
                if (data && data.video_a && data.video_b && this.updateVideos) {
                    this.updateVideos(unwrap(data.video_a), unwrap(data.video_b), unwrap(data.fps), unwrap(data.mode));
                }
            };
        }
    },
    async setup(app) {
        // Helper: ComfyUI wraps all ui values in arrays — unwrap if needed
        const unwrap = (v) => (Array.isArray(v) ? v[0] : v);
        api.addEventListener("executed", ({ detail }) => {
            if (!detail || !detail.node || !detail.output) return;
            const node = app.graph?.getNodeById(Number(detail.node)) || app.graph?.getNodeById(detail.node);
            if (node && (node.type === "RT_Video_Compare" || node.type === "RTVideoCompare" || node.comfyClass === "RT_Video_Compare" || node.comfyClass === "RTVideoCompare")) {
                const out = detail.output;
                const data = (out && out.video_a) ? out : (out && out.ui ? out.ui : null);
                if (data && data.video_a && data.video_b && node.updateVideos) {
                    node.updateVideos(unwrap(data.video_a), unwrap(data.video_b), unwrap(data.fps), unwrap(data.mode));
                }
            }
        });
    }
});
