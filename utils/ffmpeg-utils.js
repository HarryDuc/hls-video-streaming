const ffmpeg = require('fluent-ffmpeg');
const ffprobePath = require('ffprobe-static').path;
const ffmpegPath = require('ffmpeg-static');
const fs = require('fs-extra');
const path = require('path');
const { updateJsonData } = require('./updateJsonData');

ffmpeg.setFfmpegPath(ffmpegPath);
ffmpeg.setFfprobePath(ffprobePath);

const RESOLUTION_CONFIGS = [
  { name: '144p', height: 144, width: 256, bitrate: '200k', audioBitrate: '64k' },
  { name: '240p', height: 240, width: 426, bitrate: '400k', audioBitrate: '64k' },
  { name: '360p', height: 360, width: 640, bitrate: '800k', audioBitrate: '96k' },
  { name: '480p', height: 480, width: 854, bitrate: '1400k', audioBitrate: '128k' },
  { name: '720p', height: 720, width: 1280, bitrate: '2800k', audioBitrate: '128k' },
  { name: '1080p', height: 1080, width: 1920, bitrate: '5000k', audioBitrate: '192k' },
];

async function getVideoMetadata(filePath) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err) return reject(err);

      const videoStream = metadata.streams.find(s => s.codec_type === 'video');
      if (!videoStream) return reject(new Error('No video stream found'));

      resolve({
        width: videoStream.width,
        height: videoStream.height,
        duration: metadata.format.duration,
      });
    });
  });
}

function getAvailableResolutions(videoHeight) {
  return RESOLUTION_CONFIGS.filter(config => config.height <= videoHeight);
}

async function generateThumbnail(filePath, outputDir) {
  return new Promise((resolve, reject) => {
    ffmpeg(filePath)
      .on('filenames', function (filenames) {
        console.log('Generating thumbnail:', filenames);
      })
      .on('end', function () {
        console.log('Thumbnail generation completed.');
        resolve();
      })
      .on('error', function (err) {
        console.error('Error generating thumbnail:', err);
        reject(err);
      })
      .screenshots({
        count: 1,
        folder: outputDir,
        filename: 'thumbnail.webp',
        size: '320x?',
      });
  });
}

async function copyOriginalVideo(filePath, outputDir) {
  const originalPath = path.join(outputDir, 'original.mp4');
  await fs.copy(filePath, originalPath);
  console.log('Original video copied to:', originalPath);
  return originalPath;
}

async function generateHLSForResolution(filePath, outputDir, resolution) {
  const resolutionDir = path.join(outputDir, 'hls', resolution.name);
  await fs.ensureDir(resolutionDir);

  return new Promise((resolve, reject) => {
    ffmpeg(filePath)
      .outputOptions([
        '-c:v libx264',
        '-c:a aac',
        '-preset fast',
        '-crf 22',
        `-vf scale=${resolution.width}:${resolution.height}`,
        `-b:v ${resolution.bitrate}`,
        `-maxrate ${resolution.bitrate}`,
        `-bufsize ${parseInt(resolution.bitrate) * 2}k`,
        `-b:a ${resolution.audioBitrate}`,
        '-profile:v main',
        '-level 4.0',
        '-sc_threshold 0',
        '-g 48',
        '-keyint_min 48',
        '-start_number 0',
        '-hls_time 6',
        '-hls_list_size 0',
        '-hls_playlist_type vod',
        '-hls_segment_filename', path.join(resolutionDir, 'segment%03d.ts'),
        '-f hls',
      ])
      .output(path.join(resolutionDir, 'index.m3u8'))
      .on('end', () => {
        console.log(`${resolution.name} HLS generation completed.`);
        resolve();
      })
      .on('error', (err) => {
        console.error(`Error generating ${resolution.name}:`, err);
        reject(err);
      })
      .on('stderr', (line) => {
        console.log(`FFmpeg [${resolution.name}]:`, line);
      })
      .run();
  });
}

async function generateMasterPlaylist(outputDir, resolutions) {
  const masterPlaylistPath = path.join(outputDir, 'hls', 'master.m3u8');
  let content = '#EXTM3U\n#EXT-X-VERSION:3\n\n';

  for (const resolution of resolutions) {
    const bandwidth = parseInt(resolution.bitrate) * 1000 + parseInt(resolution.audioBitrate) * 1000;
    content += `#EXT-X-STREAM-INF:BANDWIDTH=${bandwidth},RESOLUTION=${resolution.width}x${resolution.height},NAME="${resolution.name}"\n`;
    content += `${resolution.name}/index.m3u8\n\n`;
  }

  await fs.writeFile(masterPlaylistPath, content);
  console.log('Master playlist created:', masterPlaylistPath);
}

async function generateVideoSegments(filePath, outputDir, title, res) {
  let responseSent = false;

  try {
    const metadata = await getVideoMetadata(filePath);
    console.log('Video metadata:', metadata);

    const availableResolutions = getAvailableResolutions(metadata.height);
    console.log('Available resolutions:', availableResolutions.map(r => r.name).join(', '));

    await copyOriginalVideo(filePath, outputDir);

    const hlsDir = path.join(outputDir, 'hls');
    await fs.ensureDir(hlsDir);

    for (const resolution of availableResolutions) {
      await generateHLSForResolution(filePath, outputDir, resolution);
    }

    await generateMasterPlaylist(outputDir, availableResolutions);

    await fs.remove(filePath);

    updateJsonData(
      title,
      `videos/${title}/hls/master.m3u8`,
      `videos/${title}/thumbnail.webp`,
      availableResolutions.map(r => r.name)
    );

    console.log('Video processing completed successfully.');

    if (!res.headersSent) {
      responseSent = true;
      res.json({
        message: 'Video uploaded and converted successfully.',
        resolutions: availableResolutions.map(r => r.name)
      });
    }
  } catch (err) {
    console.error('Error processing video:', err);
    if (!res.headersSent && !responseSent) {
      responseSent = true;
      res.status(500).json({ message: 'Error processing video: ' + err.message });
    }
    throw err;
  }
}

module.exports = { generateThumbnail, generateVideoSegments };
