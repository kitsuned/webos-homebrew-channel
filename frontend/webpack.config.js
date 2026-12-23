const path = require('path');
const MiniCssExtractPlugin = require('mini-css-extract-plugin');
const autoprefixer = require('autoprefixer');
const fs = require('node:fs');
const { DefinePlugin } = require('webpack');
const { assets } = require('../package.json');
const appInfo = require('../appinfo.json');
const previewInfo = require('./preview.json');

const targets = ['Safari 6', 'Chrome 38'];

// Only the deprecated Moonstone font families reference Black, Thin and MediumItalic.
// Keep the current Moonstone families, icon font and the channel's own faces.
const channelFonts = {
  postcssPlugin: 'channel-fonts',
  AtRule: {
    'font-face': (rule) => {
      rule.walkDecls('font-family', ({ value }) => {
        if (value === '"MuseoSans"' || value === '"Moonstone Miso"') rule.remove();
      });
    },
  },
};

module.exports = (env) => ({
  target: ['web', 'es5'],
  cache: env.production ? false : { type: 'filesystem', buildDependencies: { config: [__filename] } },
  mode: env.production ? 'production' : 'development',
  devtool: env.production ? false : 'source-map',
  entry: ['./frontend/legacy.js', 'web-animations-js', './frontend/index.jsx'],
  output: {
    path: path.resolve(__dirname, env.preview ? '../dist-preview' : '../dist'),
    clean: Boolean(env.preview),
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
          MiniCssExtractPlugin.loader,
          // Use asset paths directly. WebKit 537.41 serializes new URL() as "[object URL]".
          {
            loader: 'css-loader',
            options: { esModule: false, modules: { auto: true, namedExport: false, localIdentName: '[hash:base64:6]' } },
          },
          {
            loader: 'postcss-loader',
            options: {
              postcssOptions: {
                plugins: [channelFonts, autoprefixer({ overrideBrowserslist: targets })],
              },
            },
          },
        ],
      },
      { test: /\.(ttf|woff2?)$/, type: 'asset/resource' },
    ],
  },
  plugins: [
    new DefinePlugin({ __HBC_PREVIEW__: JSON.stringify(Boolean(env.preview)) }),
    new MiniCssExtractPlugin({ filename: 'app.css' }),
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
        for (const asset of env.preview ? ['assets'] : assets) {
          fs.cpSync(asset, path.join(output, asset), { recursive: true });
          const dependencies = fs.statSync(asset).isDirectory() ? compilation.contextDependencies : compilation.fileDependencies;
          dependencies.add(path.resolve(asset));
        }
        if (env.preview) {
          fs.cpSync('assets-preview', path.join(output, 'assets'), { recursive: true });
          compilation.contextDependencies.add(path.resolve('assets-preview'));
          fs.writeFileSync(
            path.join(output, 'appinfo.json'),
            JSON.stringify(
              {
                ...appInfo,
                ...previewInfo,
              },
              null,
              4,
            ) + '\n',
          );
          compilation.fileDependencies.add(path.resolve('appinfo.json'));
          compilation.fileDependencies.add(path.resolve('frontend/preview.json'));
        }
      });
    },
  ],
  performance: { hints: false },
});
