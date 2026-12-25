export const eslintVersions = { 9: '9.39.5', 10: '10.17.0' }

// The parser and the packages that some plugins need next to them.
export const sharedPackages = {
  '@typescript-eslint/parser': '8.77.0',
  typescript: '6.0.3',
}

/**
 * Plugins to measure. Those that do not support ESLint 10 use ESLint 9. Biome loads the bundle once
 * per thread, so a large bundle needs fewer threads to fit in memory.
 */
export const plugins = [
  { name: 'eslint-plugin-unicorn', version: '81.0.2', namespace: 'unicorn' },
  { name: 'eslint-plugin-sonarjs', version: '4.2.3', namespace: 'sonarjs', threads: 2 },
  { name: 'eslint-plugin-regexp', version: '3.3.3', namespace: 'regexp' },
  { name: 'eslint-plugin-promise', version: '7.3.0', namespace: 'promise' },
  { name: '@stylistic/eslint-plugin', version: '6.1.1', namespace: '@stylistic' },
  { name: 'eslint-plugin-perfectionist', version: '5.14.0', namespace: 'perfectionist' },
  {
    name: 'eslint-plugin-simple-import-sort',
    version: '14.0.0',
    namespace: 'simple-import-sort',
  },
  { name: 'eslint-plugin-react', version: '7.37.5', namespace: 'react', eslint: 9 },
  { name: 'eslint-plugin-react-hooks', version: '7.1.1', namespace: 'react-hooks' },
  { name: 'eslint-plugin-jsx-a11y', version: '6.10.2', namespace: 'jsx-a11y', eslint: 9 },
  { name: 'eslint-plugin-jsdoc', version: '65.10.0', namespace: 'jsdoc' },
  {
    name: '@typescript-eslint/eslint-plugin',
    version: '8.77.0',
    namespace: '@typescript-eslint',
    language: 'typescript',
  },
  { name: 'eslint-plugin-import-x', version: '4.20.4', namespace: 'import-x' },
].map((plugin) => ({ eslint: 10, language: 'javascript', threads: 4, ...plugin }))

/** Projects whose source is checked, at the commit of a release. */
export const projects = [
  {
    language: 'javascript',
    repository: 'axios/axios',
    version: '1.23.0',
    commit: '18688132587885a6e376057b1cf7daaffdeae9d0',
    directory: 'lib',
  },
  {
    language: 'javascript',
    repository: 'reactjs/react-transition-group',
    version: '4.4.5',
    commit: '4cb51a9be0ebf508cb8f6506452097f7ebb874fe',
    directory: 'src',
  },
  {
    language: 'typescript',
    repository: 'pmndrs/zustand',
    version: '5.1.1',
    commit: '599b8d288c51ce2b395bbeb27f2f6f53bef2fbc9',
    directory: 'src',
  },
  {
    language: 'typescript',
    repository: 'emilkowalski/sonner',
    version: '2.0.8',
    commit: '6739aca5f668a33a4fd1d2fd9f758dff95c57466',
    directory: 'src',
  },
]
