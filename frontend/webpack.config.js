const path = require('path');
const autoprefixer = require('autoprefixer');
const fs = require('node:fs');
const { assets } = require('../package.json');

const targets = ['Safari 6', 'Chrome 38'];

module.exports = (env) => ({
  target: ['web', 'es5'],
  cache: env.production ? false : { type: 'filesystem', buildDependencies: { config: [__filename] } },
  mode: env.production ? 'production' : 'development',
  devtool: env.production ? false : 'source-map',
  entry: ['./frontend/legacy.js', 'web-animations-js', './frontend/index.jsx'],
  output: {
    path: path.resolve(__dirname, '../dist'),
    filename: 'app.js',
    assetModuleFilename: 'fonts/[name][ext]',
    publicPath: '',
  },
  resolve: {
    extensions: ['.js', '.jsx'],
  },
  module: {
    rules: [
      // The app uses neither iLib calendars nor Spotlight's debug overlay.
      { test: /@enact\/i18n\//, resolve: { alias: { '../src/glue$': false, './glue$': false } } },
      { test: /@enact\/spotlight\/SpotlightRootDecorator\//, resolve: { alias: { '../styles/debug.less$': false } } },
      {
        test: /\.[cm]?jsx?$/,
        exclude: /node_modules\/core-js/,
        loader: 'babel-loader',
        options: {
          configFile: false,
          sourceType: 'unambiguous',
          targets,
          presets: [
            ['@babel/preset-env', { useBuiltIns: 'usage', corejs: '3.36' }],
            ['@babel/preset-react', { runtime: 'automatic' }],
          ],
        },
      },
      {
        test: /\.css$/,
        use: [
          'style-loader',
          // Use asset paths directly. WebKit 537.41 serializes new URL() as "[object URL]".
          { loader: 'css-loader', options: { esModule: false, modules: { auto: true, namedExport: false } } },
          {
            loader: 'postcss-loader',
            options: { postcssOptions: { plugins: [autoprefixer({ overrideBrowserslist: targets })] } },
          },
        ],
      },
      { test: /\.(ttf|woff2?)$/, type: 'asset/resource' },
    ],
  },
  plugins: [
    // Retain executable bits on service scripts and binaries in the IPK.
    function copyAssets(compiler) {
      compiler.hooks.afterEmit.tap('copyAssets', (compilation) => {
        const { path: output } = compilation.outputOptions;
        fs.copyFileSync('frontend/index.html', path.join(output, 'index.html'));
        compilation.fileDependencies.add(path.resolve('frontend/index.html'));
        for (const family of ['Miso', 'MuseoSans']) {
          const license = require.resolve(`@enact/moonstone/fonts/${family}/LICENSE.txt`);
          fs.copyFileSync(license, path.join(output, 'fonts', family + '-LICENSE.txt'));
          compilation.fileDependencies.add(license);
        }
        for (const asset of assets) {
          fs.cpSync(asset, path.join(output, asset), { recursive: true });
          const dependencies = fs.statSync(asset).isDirectory() ? compilation.contextDependencies : compilation.fileDependencies;
          dependencies.add(path.resolve(asset));
        }
      });
    },
  ],
  performance: { hints: false },
});
