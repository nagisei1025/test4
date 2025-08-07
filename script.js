let allData = [];
let times = [];
let map;
let slider;
let playing = false;
let interval;
let speed = 1;
const speedOptions = [1, 5, 10, 20, 30];
let speedIndex = 0;
let chartInstance = null;

// 地図上の矢印色（風速グラデーション）
function getColor(windSpeed) {
  const scale = Math.min(Math.max(windSpeed / 20, 0), 1);
  const r = Math.round(80 + scale * 100);
  const g = Math.round(150 - scale * 150);
  const b = Math.round(220 - scale * 220);
  return `rgba(${r},${g},${b},0.8)`;
}

// 地図更新（現在の時間に対応する矢印を表示）
function updateMap(time) {
  if (!map) return;

  map.eachLayer(layer => {
    if (layer instanceof L.Marker) map.removeLayer(layer);
  });

  const filtered = allData.filter(d => d.datetime === time);
  filtered.forEach(d => {
    const color = getColor(d.wind_speed);
    const icon = L.divIcon({
      html: `
        <svg width="60" height="60" viewBox="0 0 60 60" style="transform: rotate(${d.direction}deg);">
          <polygon points="0,30 40,10 40,25 60,30 40,35 40,50" fill="${color}" />
        </svg>
      `,
      className: ''
    });

    L.marker([d.lat, d.lng], { icon }).addTo(map)
      .bindPopup(`<b>${d.name}</b><br>${d.datetime}<br>風速: ${d.wind_speed} m/s<br>風向: ${d.direction}°`);
  });

  const index = times.indexOf(time);
  if (slider) slider.value = index;
}

// 再生・一時停止トグル
function togglePlayback() {
  playing = !playing;
  const btn = document.querySelector("button[onclick='togglePlayback()']");
  btn.textContent = playing ? "⏸ 停止" : "▶ 再生";

  if (playing) {
    interval = setInterval(() => {
      let next = (parseInt(slider.value) + 1) % times.length;
      slider.value = next;
      updateMap(times[next]);
    }, 3000 / speed);
  } else {
    clearInterval(interval);
  }
}

// 倍速変更処理
function changeSpeed() {
  const selected = document.getElementById("speedSelector");
  speed = parseInt(selected.value);
  if (playing) {
    clearInterval(interval);
    interval = setInterval(() => {
      let next = (parseInt(slider.value) + 1) % times.length;
      slider.value = next;
      updateMap(times[next]);
    }, 3000 / speed);
  }
}

// 地図・スライダー初期化（遅延 invalidateSize 付き）
window.addEventListener("DOMContentLoaded", () => {
  slider = document.getElementById("timeSlider");
  slider.addEventListener("input", () => updateMap(times[slider.value]));

  map = L.map('map').setView([35.28, 136.24], 14);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  map.whenReady(() => {
    setTimeout(() => {
      map.invalidateSize(); // ← 地図崩れ防止の決定打！
      if (times.length > 0) {
        updateMap(times[times.length - 1]);
        slider.value = times.length - 1;
      }
    }, 300); // 遅延させることでCSSレイアウトの安定を待つ
  });

  loadCSVDownloadList();
});

// CSVの形式ごとのパース処理
function parseCSV(csvText, location) {
  const lines = csvText.trim().split("\n");
  const rows = location === "YOT" ? lines.slice(6) : lines.slice(2);

  return rows.map(row => {
    const cols = row.split(',');
    let datetime = '', direction = 0, wind_speed = 0, name = '', lat = 0, lng = 0;

    if (location === "YOT") {
      const date = new Date(cols[0]);
      datetime = `${date.getFullYear()}-${String(date.getMonth()+1).padStart(2,'0')}-${String(date.getDate()).padStart(2,'0')} ${String(date.getHours()).padStart(2,'0')}:${String(date.getMinutes()).padStart(2,'0')}:00`;
      wind_speed = parseFloat(cols[1]);
      direction = parseFloat(cols[3]);
      name = "ヨット部艇庫";
      lat = 35.28265;
      lng = 136.24581;
    } else {
      const [d, m, y] = cols[0].split('-');
      datetime = `20${y}-${m}-${d} ${cols[1].slice(0,5)}:00`;
      direction = parseFloat(cols[2]);
      if (location === "RYO") direction = (direction + 180) % 360;
      wind_speed = parseFloat(cols[4]);

      switch (location) {
        case "WIN":
          name = "ウィンドサーフィン部艇庫"; lat = 35.28530; lng = 136.23880; break;
        case "RYO":
          name = "学生寮屋上"; lat = 35.27549; lng = 136.23590; break;
        case "MTB":
          name = "前川さん宅"; lat = 35.28100; lng = 136.23000; break;
      }
    }

    return { name, datetime, lat, lng, direction, wind_speed };
  });
}

// Firebaseに同ファイルが存在していれば削除する
async function checkAndReplaceExistingCSV(location, year, month, filename) {
  const q = query(
    collection(firebaseDB, "uploads"),
    where("location", "==", location),
    where("year", "==", year),
    where("month", "==", month)
  );

  const snapshot = await getDocs(q);
  if (!snapshot.empty) {
    const confirmReplace = confirm(`${location}_${year.slice(2)}${month}.csv はすでに存在します。置き換えますか？`);
    if (!confirmReplace) {
      alert("アップロードをキャンセルしました");
      return false;
    }

    for (const docSnap of snapshot.docs) {
      const data = docSnap.data();
      const docId = docSnap.id;
      const path = `uploads/${data.filename}`;
      try {
        await deleteObject(ref(firebaseStorage, path));
        await deleteDoc(doc(firebaseDB, "uploads", docId));
      } catch (e) {
        console.error("削除失敗:", e);
        alert("既存CSVの削除に失敗しました");
        return false;
      }
    }
  }

  return true;
}

// CSVファイルをアップロード
async function handleUpload() {
  const location = document.querySelector('#uploadSiteButtons .active')?.dataset.site;
  const year = document.getElementById('uploadYearSelect').value;
  const month = document.getElementById('uploadMonthSelect').value;
  const fileInput = document.getElementById('csvFileInput');
  const file = fileInput.files[0];

  if (!file || !file.name.endsWith('.csv')) {
    alert("CSVファイルを選択してください");
    return;
  }
  if (!location || !year || !month) {
    alert("地点・年月をすべて選択してください");
    return;
  }

  const filename = `${location}_${year.slice(2)}${month}.csv`;
  const shouldProceed = await checkAndReplaceExistingCSV(location, year, month, filename);
  if (!shouldProceed) return;

  const storageRef = ref(firebaseStorage, `uploads/${filename}`);
  const fileData = await file.text();

  let parsedData;
  try {
    parsedData = parseCSV(fileData, location);
    if (!parsedData || parsedData.length === 0) throw new Error("空または不正な形式");
  } catch (e) {
    alert("CSVの解析に失敗しました: " + e.message);
    return;
  }

  allData = [...allData, ...parsedData];
  times = [...new Set(allData.map(d => d.datetime))].sort();
  slider.max = times.length - 1;
  updateMap(times[times.length - 1]);
  slider.value = times.length - 1;

  try {
    await uploadBytes(storageRef, new TextEncoder().encode(fileData));
    const url = await getDownloadURL(storageRef);

    await addDoc(collection(firebaseDB, "uploads"), {
      location,
      year,
      month,
      filename,
      url,
      uploadedAt: serverTimestamp()
    });

    alert("アップロード成功！");
    fileInput.value = '';
    loadCSVDownloadList();
  } catch (e) {
    console.error(e);
    alert("Firebaseへのアップロードに失敗しました");
  }
}

// グラフ描画（Chart.js）
function drawGraph() {
  const checkedSites = Array.from(document.querySelectorAll('#graphSiteButtons .active')).map(btn => btn.dataset.site);
  const graphType = document.querySelector('input[name="graphType"]:checked')?.value;
  const startDate = document.getElementById("startDate").value;
  const endDate = document.getElementById("endDate").value;

  if (!checkedSites.length || !startDate || !endDate) {
    alert("地点・開始日・終了日をすべて選んでください");
    return;
  }

  if (new Date(startDate) > new Date(endDate)) {
    alert("開始日は終了日より前にしてください");
    return;
  }

  const filtered = allData.filter(d => {
    const dt = new Date(d.datetime);
    return dt >= new Date(startDate) && dt <= new Date(endDate) && checkedSites.includes(getSiteCode(d.name));
  });

  if (!filtered.length) {
    alert("指定条件に合致するデータがありません");
    return;
  }

  const grouped = {};
  checkedSites.forEach(site => grouped[site] = []);
  filtered.forEach(d => grouped[getSiteCode(d.name)].push(d));

  const datasets = Object.entries(grouped).map(([site, data]) => ({
    label: site,
    data: data.map(d => ({ x: d.datetime, y: d[graphType] })),
    borderColor: getColorForSite(site),
    backgroundColor: getColorForSite(site),
    fill: false,
    tension: 0.2
  }));

  const ctx = document.getElementById("windChart").getContext("2d");
  if (chartInstance) chartInstance.destroy();
  chartInstance = new Chart(ctx, {
    type: "line",
    data: { datasets },
    options: {
      responsive: true,
      scales: {
        x: { type: 'time', time: { unit: 'hour' }, title: { display: true, text: '日時' }},
        y: { title: { display: true, text: graphType === 'wind_speed' ? '風速 (m/s)' : '風向 (°)' }}
      },
      plugins: {
        legend: { position: 'top' },
        title: { display: true, text: graphType === 'wind_speed' ? '風速グラフ' : '風向グラフ' }
      }
    }
  });
}

// グラフ画像をPNGとして保存
function exportGraph() {
  const canvas = document.getElementById("windChart");
  const link = document.createElement("a");
  link.href = canvas.toDataURL("image/png");
  link.download = "wind-graph.png";
  link.click();
}

// CSV一覧表示と削除機能
async function loadCSVDownloadList() {
  const container = document.getElementById("csvList");
  if (!container) return;

  container.innerHTML = "<h3>アップロード済みCSV一覧</h3>";

  try {
    const snapshot = await getDocs(collection(firebaseDB, "uploads"));
    if (snapshot.empty) {
      container.innerHTML += "<p>まだCSVはありません</p>";
      return;
    }

    const list = document.createElement("ul");
    snapshot.forEach(docSnap => {
      const data = docSnap.data();
      const item = document.createElement("li");
      item.innerHTML = `
        <strong>${data.location}</strong> (${data.year}/${data.month}):
        <a href="${data.url}" download>CSVをダウンロード</a>
        <button data-docid="${docSnap.id}" data-path="uploads/${data.filename}" class="delete-btn">削除</button>
      `;
      list.appendChild(item);
    });

    container.appendChild(list);

    container.addEventListener("click", async e => {
      if (e.target.classList.contains("delete-btn")) {
        const docId = e.target.getAttribute("data-docid");
        const path = e.target.getAttribute("data-path");
        if (!confirm("このCSVを削除しますか？")) return;

        try {
          await deleteObject(ref(firebaseStorage, path));
          await deleteDoc(doc(firebaseDB, "uploads", docId));
          alert("削除しました");
          loadCSVDownloadList();
        } catch (e) {
          console.error(e);
          alert("削除に失敗しました");
        }
      }
    });
  } catch (e) {
    console.error(e);
    alert("CSV一覧の取得に失敗しました");
  }
}

// サイトコード取得（地点ごとのID→コード変換）
function getSiteCode(name) {
  if (name.includes("ヨット")) return "YOT";
  if (name.includes("ウィンド")) return "WIN";
  if (name.includes("学生寮")) return "RYO";
  if (name.includes("前川")) return "MTB";
  return "";
}

// グラフ線色（サイトごと）
function getColorForSite(code) {
  const colors = {
    YOT: "#007bff",
    WIN: "#28a745",
    RYO: "#ffc107",
    MTB: "#dc3545"
  };
  return colors[code] || "#666";
}

// 年/月/時/分のセレクト要素にオプションを追加
function populateSelectOptions() {
  const now = new Date();
  const years = Array.from({ length: now.getFullYear() - 2019 }, (_, i) => now.getFullYear() - i);
  const months = Array.from({ length: 12 }, (_, i) => String(i + 1).padStart(2, '0'));
  const hours = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, '0'));
  const minutes = Array.from({ length: 12 }, (_, i) => String(i * 5).padStart(2, '0'));

  const sets = [
    { id: "uploadYearSelect", options: years },
    { id: "downloadYearSelect", options: years },
    { id: "uploadMonthSelect", options: months },
    { id: "downloadMonthSelect", options: months },
    { id: "hourSelect", options: hours },
    { id: "minuteSelect", options: minutes }
  ];

  sets.forEach(set => {
    const select = document.getElementById(set.id);
    if (select) {
      set.options.forEach(val => {
        const opt = document.createElement("option");
        opt.value = val;
        opt.textContent = set.id.includes("Month") ? `${val}月` : val;
        select.appendChild(opt);
      });
    }
  });
}

// 地点ボタンの選択切替（単一 or 複数）
function setupToggleButtons(groupId, allowMultiple = false) {
  const container = document.getElementById(groupId);
  if (!container) return;

  container.querySelectorAll("button").forEach(btn => {
    btn.addEventListener("click", () => {
      if (allowMultiple) {
        btn.classList.toggle("active");
      } else {
        container.querySelectorAll("button").forEach(b => b.classList.remove("active"));
        btn.classList.add("active");
      }
    });
  });
}

// ページ初期化処理（DOM読み込み後）
window.addEventListener("DOMContentLoaded", () => {
  populateSelectOptions();

  setupToggleButtons("uploadSiteButtons", false);
  setupToggleButtons("downloadSiteButtons", false);
  setupToggleButtons("graphSiteButtons", true);

  slider = document.getElementById("timeSlider");
  slider.addEventListener("input", () => {
    updateMap(times[slider.value]);
  });

  map = L.map('map').setView([35.28, 136.24], 14);
  L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
    attribution: '&copy; OpenStreetMap contributors'
  }).addTo(map);

  map.whenReady(() => {
    setTimeout(() => {
      map.invalidateSize(); // ← 安定表示のために遅延呼び出し！
      if (times.length > 0) {
        updateMap(times[times.length - 1]);
        slider.value = times.length - 1;
      }
    }, 300);
  });

  loadCSVDownloadList();
});
