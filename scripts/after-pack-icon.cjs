/* electron-builder afterPack: embute build/icon.ico no .exe do Windows.
   Usa resedit (recursos PE) para funcionar no Linux sem wine/rcedit.
   Também confere o grupo de ícones depois da gravação. */
'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { NtExecutable, NtExecutableResource, Resource, Data } = require('resedit');

function sizesOf(iconFile) {
  return iconFile.icons
    .map(icon => `${icon.width || 256}x${icon.height || 256}`)
    .sort();
}

function groupSizes(groups) {
  return groups
    .flatMap(group => group.icons.map(icon => `${icon.width || 256}x${icon.height || 256}`))
    .sort();
}

function applyVersionInfo(resources, version) {
  const versions = Resource.VersionInfo.fromEntries(resources.entries);
  if (!versions.length) return;
  const info = versions[0];
  const language = info.getAllLanguagesForStringValues()[0] ?? { lang: 1033, codepage: 1200 };
  info.setStringValues(language, {
    CompanyName: 'OctoBase',
    FileDescription: 'OctoBase — Oracle IDE',
    FileVersion: version,
    InternalName: 'OctoBase',
    LegalCopyright: 'Copyright © 2026 OctoBase',
    OriginalFilename: 'OctoBase.exe',
    ProductName: 'OctoBase',
    ProductVersion: version,
  });
  info.setFileVersion(version);
  info.setProductVersion(version);
  info.outputToResourceEntries(resources.entries);
}

function applyBranding(exePath, icoPath, version) {
  const source = Data.IconFile.from(fs.readFileSync(icoPath));
  const exe = NtExecutable.from(fs.readFileSync(exePath));
  const resources = NtExecutableResource.from(exe);
  const groups = Resource.IconGroupEntry.fromEntries(resources.entries);
  if (!groups.length) throw new Error('executável sem grupo de ícones');

  for (const group of groups) {
    Resource.IconGroupEntry.replaceIconsForResource(
      resources.entries,
      group.id,
      group.lang,
      source.icons.map(icon => icon.data),
    );
  }
  applyVersionInfo(resources, version);
  resources.outputResource(exe);
  fs.writeFileSync(exePath, Buffer.from(exe.generate()));

  const check = NtExecutableResource.from(NtExecutable.from(fs.readFileSync(exePath)));
  const expected = sizesOf(source);
  const actual = groupSizes(Resource.IconGroupEntry.fromEntries(check.entries));
  if (JSON.stringify(actual) !== JSON.stringify(expected)) {
    throw new Error(`ícone não aplicado (esperado ${expected.join(',')}; obtido ${actual.join(',')})`);
  }
  return expected;
}

module.exports = async function afterPack(context) {
  if (context.electronPlatformName !== 'win32') return;
  const exe = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.exe`);
  const ico = path.join(context.packager.projectDir, 'build', 'icon.ico');
  const version = String(context.packager.appInfo.version ?? '0.1.0');
  const sizes = applyBranding(exe, ico, version);
  console.log(`[afterPack] ícone ${sizes.join(', ')} e metadados v${version} aplicados em ${path.basename(exe)}`);
};
