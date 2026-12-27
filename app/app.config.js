// app.json plus settings that depend on where the build is going.
// EXPO_PUBLIC_BASE_URL: the path the web app is served under, e.g.
// "/Collaborative-Crossword" on GitHub Pages; empty (the site root) otherwise.
module.exports = ({ config }) => {
  const base = (process.env.EXPO_PUBLIC_BASE_URL || "").replace(/\/$/, "");
  return base ? { ...config, experiments: { ...config.experiments, baseUrl: base } } : config;
};
