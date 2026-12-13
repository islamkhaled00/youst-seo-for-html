export default {
  transpilePackages: ['@youst/adapters', '@youst/store', '@youst/cli', '@youst/core'],
  trailingSlash: true,
  typescript: { ignoreBuildErrors: true },
  eslint: { ignoreDuringBuilds: true },
};
