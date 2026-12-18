// Static template only. Filenames and annotation content go through textContent.
export const layout = `
<header>
  <a href="../" class="logo">Guitarvis</a>
  <nav><a href="../live/">Live</a><a id="player" href="../player/">Player</a><a id="editor" href="../editor/">Editor</a></nav>
</header>
<main>
  <input type="file" hidden id="files" accept="video/*,.mp4,.mov,.webm,.json" multiple>
  <div id="welcome">
    <span class="eyebrow" id="section"></span>
    <h1 id="heading"></h1>
    <p id="instruction"></p>
    <button id="drop" type="button">
      <span class="file-icon">＋</span>
      <strong>Drop a video here</strong>
      <span>Add its annotation JSON if you have one.</span>
      <span class="primary">Choose files</span>
    </button>
    <p class="tip">MP4 or WebM · JSON optional · Your files stay in this tab</p>
  </div>
  <section hidden id="workspace">
    <div class="toolbar">
      <strong id="title"></strong>
      <div class="switch" id="modes" aria-label="Visual effects">
        <button data-mode="original">Original</button><button data-mode="guide">Guide</button><button data-mode="comic">Comic</button>
      </div>
      <button id="open">Open files</button><button id="export" class="primary">Save JSON ↓</button>
    </div>
    <div class="grid">
      <div>
        <div id="deck">
          <div id="stage">
            <video id="video" preload="auto" playsinline></video>
            <canvas id="overlay"></canvas><canvas id="handles" aria-label="Edit fingertip positions or mark the guitar neck"></canvas>
          </div>
          <div id="score"><div id="bars"></div><canvas id="ticks" height="25" width="1500"></canvas><div id="cursor"></div></div>
          <input aria-label="Seek video" type="range" min="0" max="1" step="any" id="seek" value="0">
          <div class="transport">
            <button id="play" class="primary" title="Space">Play</button>
            <button id="prev" title="Previous sample (left arrow)" aria-label="Previous sample">❮</button>
            <button id="next" title="Next sample (right arrow)" aria-label="Next sample">❯</button>
            <output id="time"></output>
            <select id="rate" aria-label="Playback speed"><option value="0.25">0.25×</option><option value="0.5">0.5×</option><option value="0.75">0.75×</option><option selected value="1">1×</option><option value="1.5">1.5×</option></select>
            <button id="loop" aria-pressed="false">Loop</button><button id="mute">Mute</button><button id="full" aria-label="Fullscreen">⛶</button>
          </div>
        </div>
        <div id="summary" class="row"></div>
        <div id="editing" hidden>
          <fieldset id="controls">
            <div class="row"><span class="eyebrow">Edit at playhead</span><button id="undo" disabled>Undo</button></div>
            <div class="tools">
              <label>Chord<input id="name" placeholder="Am" maxlength="32"></label>
              <label>Frets · low to high (optional)<input id="shape" placeholder="x 0 2 2 1 0" maxlength="24"></label>
              <button id="addChord" class="primary">Set chord</button><button id="removeChord">Delete active</button>
            </div>
            <div class="tools"><button id="down">↓ Downstroke</button><button id="up">↑ Upstroke</button><button id="removeStroke">Delete nearest</button><span id="closest"></span></div>
            <div class="tools"><button id="calibrate">Mark neck</button><button id="drag" aria-pressed="false">Move fingertips</button><button id="swap">Swap hands</button></div>
            <p id="help">Pause and drag a fingertip to correct a sample. Mark the nut and 12th fret for a stationary guitar. Swap hands changes the entire take.</p>
          </fieldset>
        </div>
      </div>
      <aside>
        <section class="box" id="analysis" hidden>
          <span class="eyebrow">Analyze locally</span>
          <div class="row"><label>Pick side <select id="side"><option value="left">Left</option><option value="right">Right</option></select></label>
            <label>Samples/s <select id="fps"><option>6</option><option selected>12</option><option>20</option><option>30</option></select></label></div>
          <label><input type="checkbox" id="audio" checked> Use audio when available</label>
          <button class="primary" id="run">Find hands &amp; strums</button>
          <progress hidden id="progress" max="1" value="0"></progress>
          <p>Replaces hand and strum tracks. Keeps chord labels. Chords are entered by hand.</p>
        </section>
        <section class="box">
          <div class="row"><span class="eyebrow">Now playing</span><span id="direction"></span></div>
          <div id="chord">—</div>
          <canvas id="diagram" width="540" height="240"></canvas>
          <div class="row"><button id="backChord">← Previous</button><button id="forwardChord">Next chord →</button></div>
        </section>
        <section class="box">
          <div class="row"><span class="eyebrow">Close-up</span><select id="hand" aria-label="Magnified hand"><option value="fret">Fretting</option><option value="pick">Picking</option></select></div>
          <canvas id="lens" width="640" height="360"></canvas>
        </section>
        <button id="editTake">Edit annotations →</button>
      </aside>
    </div>
  </section>
  <div id="message" role="status"></div>
</main>
<footer><span>Space to play · ← → to step · processing stays on this device</span><a href="https://github.com/eguendelman/guitarvis" target="_blank" rel="noreferrer">GitHub</a></footer>`;
