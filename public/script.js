document.addEventListener('DOMContentLoaded', () => {
  loadVideos();
});

let currentHls = null;

function loadVideos() {
  const videoList = document.getElementById('videoList');
  videoList.innerHTML = '';
  fetch('data.json')
    .then((response) => response.json())
    .then((data) => {
      data.videos.forEach((videoData) => {
        const videoItem = document.createElement('div');
        videoItem.className =
          'flex flex-col items-center w-72 bg-gray-100 rounded-lg shadow-md p-4 mb-4';

        const resolutionBadges = videoData.resolutions
          ? videoData.resolutions.map(r => `<span class="text-xs bg-blue-500 text-white px-2 py-1 rounded mr-1">${r}</span>`).join('')
          : '';

        videoItem.innerHTML = `
              <img src="${videoData.thumb}" data-video="${videoData.video}" class="w-full object-cover rounded cursor-pointer mb-2" onclick="openModal(this)" alt="${videoData.title}">
              <div class="text-lg font-bold">${videoData.title}</div>
              <div class="mt-2">${resolutionBadges}</div>
            `;

        videoList.appendChild(videoItem);
      });
    })
    .catch((error) => {
      console.error('Error loading videos:', error);
    });
}

function openModal(videoElement) {
  const modal = document.getElementById('modal');
  const video = document.getElementById('video');
  const videoSrc = videoElement.getAttribute('data-video');
  const qualityButton = document.getElementById('qualityButton');
  const qualitySelector = document.getElementById('qualitySelector');
  const networkInfo = document.getElementById('networkInfo');

  if (currentHls) {
    currentHls.destroy();
  }

  if (Hls.isSupported()) {
    currentHls = new Hls({
      enableWorker: true,
      lowLatencyMode: false,
      backBufferLength: 90,
      maxBufferLength: 30,
      maxMaxBufferLength: 60,
      abrEwmaDefaultEstimate: 500000,
      abrBandWidthFactor: 0.95,
      abrBandWidthUpFactor: 0.7,
      abrMaxWithRealBitrate: true,
      maxLoadingDelay: 4,
      minAutoBitrate: 0,
    });

    currentHls.loadSource(videoSrc);
    currentHls.attachMedia(video);

    currentHls.on(Hls.Events.MANIFEST_PARSED, function(event, data) {
      console.log('Available levels:', data.levels);

      qualitySelector.innerHTML = '';

      const autoOption = document.createElement('div');
      autoOption.className = 'quality-option active';
      autoOption.textContent = 'Auto';
      autoOption.onclick = () => selectQuality(-1);
      qualitySelector.appendChild(autoOption);

      data.levels.forEach((level, index) => {
        const option = document.createElement('div');
        option.className = 'quality-option';
        option.textContent = `${level.height}p`;
        option.onclick = () => selectQuality(index);
        qualitySelector.appendChild(option);
      });

      video.play();
    });

    currentHls.on(Hls.Events.LEVEL_SWITCHED, function(event, data) {
      const level = currentHls.levels[data.level];
      console.log('Switched to level:', level.height + 'p');

      if (currentHls.autoLevelEnabled) {
        qualityButton.textContent = `Auto (${level.height}p)`;
      } else {
        qualityButton.textContent = `${level.height}p`;
      }
    });

    currentHls.on(Hls.Events.FRAG_LOADED, function(event, data) {
      const loadTime = data.stats.loading.end - data.stats.loading.start;
      const bandwidth = (data.stats.loaded * 8) / (loadTime / 1000);
      const bandwidthMbps = (bandwidth / 1000000).toFixed(2);

      networkInfo.textContent = `${bandwidthMbps} Mbps`;
    });

    currentHls.on(Hls.Events.ERROR, function(event, data) {
      console.error('HLS error:', data);
      if (data.fatal) {
        switch(data.type) {
          case Hls.ErrorTypes.NETWORK_ERROR:
            console.log('Network error, trying to recover...');
            currentHls.startLoad();
            break;
          case Hls.ErrorTypes.MEDIA_ERROR:
            console.log('Media error, trying to recover...');
            currentHls.recoverMediaError();
            break;
          default:
            console.log('Fatal error, destroying HLS instance');
            currentHls.destroy();
            break;
        }
      }
    });

    qualityButton.onclick = () => {
      qualitySelector.classList.toggle('active');
    };

    function selectQuality(levelIndex) {
      if (levelIndex === -1) {
        currentHls.currentLevel = -1;
        qualityButton.textContent = 'Auto';
        document.querySelectorAll('.quality-option').forEach((opt, idx) => {
          opt.classList.toggle('active', idx === 0);
        });
      } else {
        currentHls.currentLevel = levelIndex;
        const level = currentHls.levels[levelIndex];
        qualityButton.textContent = `${level.height}p`;
        document.querySelectorAll('.quality-option').forEach((opt, idx) => {
          opt.classList.toggle('active', idx === levelIndex + 1);
        });
      }
      qualitySelector.classList.remove('active');
    }

  } else if (video.canPlayType('application/vnd.apple.mpegurl')) {
    video.src = videoSrc;
    video.addEventListener('loadedmetadata', () => {
      video.play();
    });
  } else {
    console.error('HLS not supported in this browser');
  }

  modal.classList.remove('hidden');
  document.body.classList.add('no-scroll');
}

function closeModal() {
  const modal = document.getElementById('modal');
  const video = document.getElementById('video');
  const qualitySelector = document.getElementById('qualitySelector');

  video.pause();

  if (currentHls) {
    currentHls.destroy();
    currentHls = null;
  }

  qualitySelector.classList.remove('active');
  modal.classList.add('hidden');
  document.body.classList.remove('no-scroll');
}

function uploadVideo() {
  const title = document.getElementById('title').value;
  const fileInput = document.getElementById('videoUpload');

  if (!title.trim()) {
    alert('Please enter a title');
    return;
  }

  if (!fileInput.files || fileInput.files.length === 0) {
    alert('Please select a video file');
    return;
  }

  const formData = new FormData();
  formData.append('title', title);
  formData.append('video', fileInput.files[0]);

  const loader = document.getElementById('loader');
  loader.classList.remove('hidden');
  document.body.classList.add('no-scroll');

  fetch('/upload', {
    method: 'POST',
    body: formData,
  })
    .then((response) => {
      if (!response.ok) {
        throw new Error('Server error: ' + response.status);
      }
      return response.text();
    })
    .then((text) => {
      loader.classList.add('hidden');
      document.body.classList.remove('no-scroll');

      if (!text) {
        throw new Error('Empty response from server');
      }

      const data = JSON.parse(text);

      if (data.message === 'Video uploaded and converted successfully.') {
        alert(`Video uploaded successfully!\nResolutions: ${data.resolutions.join(', ')}`);
        fileInput.value = null;
        document.getElementById('title').value = '';
        loadVideos();
      } else {
        alert('Error: ' + (data.message || 'Unknown error'));
        fileInput.value = null;
      }
    })
    .catch((error) => {
      console.error('Error:', error);
      loader.classList.add('hidden');
      document.body.classList.remove('no-scroll');
      alert('Upload failed: ' + error.message);
    });
}
