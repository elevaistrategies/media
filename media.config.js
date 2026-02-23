// media.config.js
// The ONLY place you should edit groups/videos/metadata.
// Everything else lives in script.js.

export const ACTIVE_GROUP = 0;

export const VIDEO_GROUPS = {
  0: {
    name: "Featured",
    videos: [
      {
        url: "https://www.youtube.com/watch?v=jNQXAC9IVRw",
        title: "First YouTube Upload (Me at the zoo)",
        tag: "YouTube",
        description: "Classic internet fossil. Still bites."
      },
      {
        url: "https://www.youtube.com/watch?v=9bZkp7q19f0",
        title: "PSY - GANGNAM STYLE",
        tag: "Music",
        description: "If this doesn’t load, the universe is broken."
      },
      {
        url: "https://www.youtube.com/watch?v=fJ9rUzIMcZQ",
        title: "Queen – Bohemian Rhapsody",
        tag: "Legend",
        description: "Operatic chaos, politely packaged."
      }
    ]
  },

  1: {
    name: "Shorts",
    videos: [
      {
        url: "https://www.youtube.com/shorts/aqz-KE-bpKQ",
        title: "YouTube Shorts Example 1",
        tag: "Shorts",
        description: "Short-form, long-term addiction."
      },
      {
        url: "https://www.youtube.com/shorts/Zi_XLOBDo_Y",
        title: "YouTube Shorts Example 2",
        tag: "Shorts",
        description: "Blink and it’s over."
      }
    ]
  },

  2: {
    name: "Vimeo + Direct",
    videos: [
      {
        url: "https://vimeo.com/76979871",
        title: "Vimeo Staff Pick (Example)",
        tag: "Vimeo",
        description: "A known-good Vimeo link for testing."
      },
      {
        // Public CC0 test video used widely in docs. Works on GitHub Pages.
        url: "https://interactive-examples.mdn.mozilla.net/media/cc0-videos/flower.mp4",
        title: "Direct MP4 (CC0 test video)",
        tag: "MP4",
        description: "Direct-file playback (video tag)."
      }
    ]
  }
};