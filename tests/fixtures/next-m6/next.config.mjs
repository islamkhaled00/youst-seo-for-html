export default {
  transpilePackages: ['@rankmadar/adapters', '@rankmadar/store', '@rankmadar/cli', '@rankmadar/core'],
  trailingSlash: true,
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
};
