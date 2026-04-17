// app.js — Main application controller

import { state } from './state.js';
import { renderSections } from './table.js';
import { drawGeometry } from './map.js';
import { makeResizable, openHelpModal, closeHelpModal, saveSession, loadSession, exportToExcel, exportToShapefile, openDetail, closeModal, updateFileName, openCompareModal, closeCompareModal, setWorker, setSetStatusCallback, initTheme, toggleTheme } from './ui.js';
import { setOpenDetailCallback } from './table.js';

// --- Initialization ---


proj4.defs(state.CURRENT_CRS, state.PROJECTIONS[state.CURRENT_CRS]);

// --- Worker setup ---


const worker = new Worker("worker/worker.js");
setWorker(worker);

function setStatus(s) {
  document.getElementById('status').textContent = s;
}
setSetStatusCallback(setStatus);
initTheme();


worker.onmessage = (ev) => {
  const { type, payload, error } = ev.data || {};
  if (type === "ready") {
    setStatus("Ready.");
    return;
  }
  if (type === "progress") {
    setStatus(payload);
    return;
  }
  if (type === "error") {
    setStatus(error || "Error");
    alert(error);
    return;
  }
  if (type === "result") {
    try {
      const json = JSON.parse(payload);
      state.LAST.json = json;
      renderSections(json);
      drawGeometry(json);
      setStatus("Done.");
      document.getElementById('rerunReversedBtn').disabled = false;
    } catch (e) {
      console.error(e);
      setStatus("Failed to parse result.");
      alert("Failed to parse result JSON.");
    }
  }
  if (type === "shapefile_result") {
    try {
      const blob = new Blob([payload], { type: "application/zip" });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;

      const f1Name = (document.getElementById('f1-name').textContent || "file1").replace(/\.inp$/i, "").substring(0, 20);
      const f2Name = (document.getElementById('f2-name').textContent || "file2").replace(/\.inp$/i, "").substring(0, 20);
      a.download = `SWMM_Shapefiles_${f1Name}_vs_${f2Name}.zip`;

      a.click();
      URL.revokeObjectURL(url);
      setStatus("Shapefiles downloaded.");
    } catch (e) {
      console.error(e);
      setStatus("Failed to download shapefiles.");
    }
  }
};

worker.postMessage({ type: "init" });

// --- UI event listeners ---


setOpenDetailCallback(openDetail);

updateFileName('f1', 'f1-name');
updateFileName('f2', 'f2-name');


document.getElementById('go').addEventListener('click', openCompareModal);


document.getElementById('runCompareFromModal').addEventListener('click', async () => {
  const f1 = document.getElementById('f1').files?.[0];
  const f2 = document.getElementById('f2').files?.[0];
  if (!f1 || !f2) {
    alert("Please select both INP files to compare.");
    return;
  }

  const tolerances = {
    "CONDUIT_LENGTH": parseFloat(document.getElementById('tol_conduit_length').value) || 0,
    "CONDUIT_OFFSET": parseFloat(document.getElementById('tol_conduit_offset').value) || 0,
    "JUNCTION_INVERT": parseFloat(document.getElementById('tol_junction_invert').value) || 0,
    "JUNCTION_DEPTH": parseFloat(document.getElementById('tol_junction_depth').value) || 0,
    "CONDUIT_ROUGHNESS": parseFloat(document.getElementById('tol_conduit_roughness').value) || 0,
    "SUBCATCHMENT_AREA": parseFloat(document.getElementById('tol_subcatch_area').value) || 0,
    "SUBCATCHMENT_WIDTH": parseFloat(document.getElementById('tol_subcatch_width').value) || 0,
    "IGNORE_GEOMETRY": document.getElementById('tol_ignore_geometry').checked,
  };
  state.LAST.tolerances = tolerances;

  state.FILES.f1Name = f1.name;
  state.FILES.f2Name = f2.name;
  setStatus("Reading files…");
  const [b1, b2] = await Promise.all([f1.arrayBuffer(), f2.arrayBuffer()]);
  state.FILES.f1Bytes = b1;
  state.FILES.f2Bytes = b2;
  setStatus("Running comparison…");
  worker.postMessage({ type: "compare", file1: b1, file2: b2, tolerances: tolerances });
  closeCompareModal();
});


document.getElementById('saveSess').addEventListener('click', saveSession);
document.getElementById('loadSessBtn').addEventListener('click', () => document.getElementById('loadSessInput').click());
document.getElementById('loadSessInput').addEventListener('change', (ev) => {
  const f = ev.target.files?.[0];
  if (f) loadSession(f);
});


document.getElementById('exportXlsx').addEventListener('click', exportToExcel);
document.getElementById('exportShp').addEventListener('click', exportToShapefile);


document.getElementById('helpBtn').addEventListener('click', openHelpModal);
document.getElementById('themeBtn').addEventListener('click', toggleTheme);

document.getElementById('swapFilesBtn').addEventListener('click', () => {
  const f1Input = document.getElementById('f1');
  const f2Input = document.getElementById('f2');
  const f1File = f1Input.files[0];
  const f2File = f2Input.files[0];

  const dt1 = new DataTransfer();
  const dt2 = new DataTransfer();
  if (f2File) dt1.items.add(f2File);
  if (f1File) dt2.items.add(f1File);
  f1Input.files = dt1.files;
  f2Input.files = dt2.files;

  document.getElementById('f1-name').textContent = f2File ? f2File.name : 'No file selected';
  document.getElementById('f2-name').textContent = f1File ? f1File.name : 'No file selected';
});

document.getElementById('rerunReversedBtn').addEventListener('click', () => {
  if (!state.FILES.f1Bytes || !state.FILES.f2Bytes) return;

  const tmpBytes = state.FILES.f1Bytes;
  const tmpName = state.FILES.f1Name;
  state.FILES.f1Bytes = state.FILES.f2Bytes;
  state.FILES.f1Name = state.FILES.f2Name;
  state.FILES.f2Bytes = tmpBytes;
  state.FILES.f2Name = tmpName;

  setStatus("Running reversed comparison…");
  worker.postMessage({
    type: "compare",
    file1: state.FILES.f1Bytes,
    file2: state.FILES.f2Bytes,
    tolerances: state.LAST.tolerances || {},
  });
});

// Expose modal close handlers to onclick attributes in HTML
window.closeModal = closeModal;
window.closeHelpModal = closeHelpModal;
window.closeCompareModal = closeCompareModal;


document.addEventListener('DOMContentLoaded', makeResizable);

// --- Parent window integration (for iframe embedding) ---
// Allows a parent page to send files via postMessage to auto-run a comparison.
// Message format: { type: 'compare-files', file1: string, file2: string,
//                   name1: string, name2: string, tolerances?: object }
window.addEventListener('message', (ev) => {
  if (ev.data?.type !== 'compare-files') return;
  const { file1, file2, name1, name2, tolerances } = ev.data;
  if (!file1 || !file2) return;

  const enc = new TextEncoder();
  const b1 = enc.encode(file1).buffer;
  const b2 = enc.encode(file2).buffer;

  state.FILES.f1Name = name1 || 'Original.inp';
  state.FILES.f2Name = name2 || 'Updated.inp';
  state.FILES.f1Bytes = b1;
  state.FILES.f2Bytes = b2;

  // Update filename display
  document.getElementById('f1-name').textContent = state.FILES.f1Name;
  document.getElementById('f2-name').textContent = state.FILES.f2Name;

  const tol = tolerances || {};
  setStatus("Running comparison (from parent)…");
  worker.postMessage({
    type: "compare",
    file1: b1,
    file2: b2,
    tolerances: {
      CONDUIT_LENGTH: tol.CONDUIT_LENGTH || 0,
      CONDUIT_OFFSET: tol.CONDUIT_OFFSET || 0,
      JUNCTION_INVERT: tol.JUNCTION_INVERT || 0,
      JUNCTION_DEPTH: tol.JUNCTION_DEPTH || 0,
      CONDUIT_ROUGHNESS: tol.CONDUIT_ROUGHNESS || 0,
      SUBCATCHMENT_AREA: tol.SUBCATCHMENT_AREA || 0,
      SUBCATCHMENT_WIDTH: tol.SUBCATCHMENT_WIDTH || 0,
    }
  });
});
