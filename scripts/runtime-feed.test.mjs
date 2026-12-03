import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";
import test from "node:test";

import {
  REQUIRED_LLAMACPP_VARIANTS,
  buildRuntimeFeed,
  resolveStableLlamaRelease,
  signRuntimeFeed,
  validateRuntimeFeed,
  verifySignedRuntimeFeed,
} from "./runtime-feed-lib.mjs";

const sha = (character) => character.repeat(64);
const githubAsset = (repo, tag, name, character = "a", size = 10) => ({
  name,
  size,
  digest: `sha256:${sha(character)}`,
  browser_download_url: `https://github.com/${repo}/releases/download/${tag}/${name}`,
});

function llamaAssets(tag) {
  const build = tag.slice(1);
  return [
    `llama-b${build}-bin-macos-arm64.tar.gz`,
    `llama-b${build}-bin-ubuntu-x64.tar.gz`,
    `llama-b${build}-bin-ubuntu-rocm-7.0-x64.tar.gz`,
    `llama-b${build}-bin-ubuntu-vulkan-x64.tar.gz`,
    `llama-b${build}-bin-ubuntu-sycl-fp32-x64.tar.gz`,
    `llama-b${build}-bin-ubuntu-arm64.tar.gz`,
    `llama-b${build}-bin-ubuntu-vulkan-arm64.tar.gz`,
    `llama-b${build}-bin-win-cpu-x64.zip`,
    `llama-b${build}-bin-win-cuda-12.4-x64.zip`,
    "cudart-llama-bin-win-cuda-12.4-x64.zip",
    `llama-b${build}-bin-win-rocm-7.0-x64.zip`,
    `llama-b${build}-bin-win-vulkan-x64.zip`,
    `llama-b${build}-bin-win-sycl-x64.zip`,
    `llama-b${build}-bin-win-cpu-arm64.zip`,
  ].map((name, index) => githubAsset("ggml-org/llama.cpp", tag, name, "b", index + 1));
}

function fixtureGitHub() {
  const ollamaTag = "v1.2.3";
  const llamaTag = "b1234";
  const ollamaNames = [
    "ollama-darwin.tgz",
    "ollama-linux-amd64.tar.zst",
    "ollama-linux-arm64.tar.zst",
    "ollama-windows-amd64.zip",
    "ollama-windows-arm64.zip",
  ];
  const ollama = {
    tag_name: ollamaTag,
    draft: false,
    prerelease: false,
    assets: ollamaNames.map((name, index) => githubAsset("ollama/ollama", ollamaTag, name, "a", index + 1)),
  };
  const stable = {
    tag_name: "v0.3.0",
    draft: false,
    prerelease: false,
    body: `Nightly build: [${llamaTag}]`,
    assets: [],
  };
  const build = { tag_name: llamaTag, draft: false, prerelease: true, assets: llamaAssets(llamaTag) };
  return async (path) => {
    if (path === "/repos/ollama/ollama/releases/latest") return ollama;
    if (path === "/repos/ggml-org/llama.cpp/releases/latest") return stable;
    if (path.includes("/releases?")) return [stable];
    if (path.endsWith(`/tags/${llamaTag}`)) return build;
    throw new Error(`unexpected GitHub fixture request ${path}`);
  };
}

function fixtureFetch({ foundationModelsPublished = false, images = "missing", imagesStatus = 500, mlxDev, trainer = "missing", imagesFast = "missing" } = {} = {}) {
  return async (url, options = {}) => {
    if (url.includes("/images-nnc/")) {
      if (imagesFast === "missing") return new Response(null, { status: 404 });
      if (url.endsWith("runtime-manifest.json")) {
        const manifest = imagesFast === "malformed"
          ? { object: "msty.nexus.images_runtime", runtimeId: "images", runtimeVersion: "0.1.0" }
          : { object: "msty.nexus.images_runtime", runtimeId: "images", variant: "nnc", runtimeVersion: "0.1.0" };
        return new Response(options.method === "HEAD" ? null : JSON.stringify(manifest));
      }
      if (url.endsWith("checksums.txt")) return new Response(`${sha("d")}  msty-nexus-images-nnc.tgz\n`);
      if (options.method === "HEAD" && url.endsWith("msty-nexus-images-nnc.tgz")) {
        return new Response(null, { headers: { "content-length": "4200000" } });
      }
    }
    if (url.includes("/trainer/")) {
      if (trainer === "missing") return new Response(null, { status: 404 });
      if (url.endsWith("runtime-manifest.json")) {
        const manifest = trainer === "malformed"
          ? { object: "msty.nexus.mlx_runtime", runtimeId: "trainer", runtimeVersion: "0.2.0-dev.1" }
          : { object: "msty.nexus.trainer_runtime", runtimeId: "trainer", runtimeVersion: "0.2.0-dev.1" };
        return new Response(options.method === "HEAD" ? null : JSON.stringify(manifest));
      }
      if (url.endsWith("checksums.txt")) return new Response(`${sha("c")}  msty-nexus-trainer.tgz\n`);
      if (options.method === "HEAD" && url.endsWith("msty-nexus-trainer.tgz")) {
        return new Response(null, { headers: { "content-length": "126000000" } });
      }
    }
    // mlxDev: undefined serves the production manifest on latest/dev/ too,
    // "missing" serves 404, and a version string serves a dev build.
    if (url.includes("/mlx/latest/dev/") && mlxDev !== undefined) {
      if (mlxDev === "missing") return new Response(null, { status: 404 });
      if (url.endsWith("runtime-manifest.json")) {
        return new Response(options.method === "HEAD" ? null : JSON.stringify({ object: "msty.nexus.mlx_runtime", runtimeId: "mlx", runtimeVersion: mlxDev }));
      }
      if (url.endsWith("checksums.txt")) return new Response(`${sha("b")}  msty-nexus-mlx.tgz\n`);
      if (options.method === "HEAD" && url.endsWith("msty-nexus-mlx.tgz")) {
        return new Response(null, { headers: { "content-length": "568506877" } });
      }
    }
    if (url.includes("/images/")) {
      if (images === "missing") return new Response(null, { status: 404 });
      if (images === "error") return new Response(null, { status: imagesStatus });
      if (url.endsWith("runtime-manifest.json")) {
        const manifest = images === "malformed"
          ? { object: "msty.nexus.mlx_runtime", runtimeId: "images", runtimeVersion: "0.1.0" }
          : { object: "msty.nexus.images_runtime", runtimeId: "images", runtimeVersion: "0.1.0" };
        return new Response(options.method === "HEAD" ? null : JSON.stringify(manifest));
      }
      if (url.endsWith("checksums.txt")) {
        return new Response(images === "no-checksum" ? `${sha("f")}  other.tgz\n` : `${sha("f")}  msty-nexus-images.tgz\n`);
      }
      if (options.method === "HEAD" && url.endsWith("msty-nexus-images.tgz")) {
        return new Response(null, { headers: { "content-length": "41000000" } });
      }
    }
    if (url.includes("/foundationmodels/")) {
      if (!foundationModelsPublished) return new Response(null, { status: 404 });
      if (url.endsWith("runtime-manifest.json")) {
        return new Response(options.method === "HEAD" ? null : JSON.stringify({ object: "msty.nexus.foundationmodels_runtime", runtimeId: "foundationmodels", runtimeVersion: "0.1.0" }));
      }
      if (url.endsWith("checksums.txt")) return new Response(`${sha("e")}  msty-nexus-afm.tgz\n`);
      if (options.method === "HEAD" && url.endsWith("msty-nexus-afm.tgz")) {
        return new Response(null, { headers: { "content-length": "265000" } });
      }
    }
    if (url.endsWith("runtime-manifest.json")) {
      return new Response(JSON.stringify({ object: "msty.nexus.mlx_runtime", runtimeId: "mlx", runtimeVersion: "0.6.2" }));
    }
    if (url.endsWith("checksums.txt")) {
      return new Response(`${sha("c")}  msty-nexus-mlx.tgz\n`);
    }
    if (options.method === "HEAD" && url.includes("/mlx/0.6.2/")) {
      return new Response(null, { headers: { "content-length": "498540732" } });
    }
    throw new Error(`unexpected fetch fixture ${options.method ?? "GET"} ${url}`);
  };
}

test("builds a complete backend-aware feed without downloading direct archives", async () => {
  let bundleInput;
  const feed = await buildRuntimeFeed({
    github: fixtureGitHub(),
    fetchImpl: fixtureFetch(),
    now: () => new Date("2026-08-31T12:00:00Z"),
    resolveBundle: async (input) => {
      bundleInput = input;
      return {
        url: "https://github.com/cloudstack-llc/catalogs/releases/download/runtime-bundle-b1234/cuda.zip",
        sha256: sha("d"),
        sizeBytes: 123,
        archiveFormat: "zip",
      };
    },
  });
  validateRuntimeFeed(feed, "stable");
  assert.deepEqual(feed.releases.map((release) => release.runtimeVersion), ["v1.2.3", "b1234", "0.6.2"]);
  assert.equal(feed.releases[0].artifacts.length, 5);
  assert.equal(feed.releases[1].artifacts.length, REQUIRED_LLAMACPP_VARIANTS.length);
  assert.equal(bundleInput.primary.name, "llama-b1234-bin-win-cuda-12.4-x64.zip");
  assert.equal(bundleInput.components[0].name, "cudart-llama-bin-win-cuda-12.4-x64.zip");
});

test("follows only the stable llama.cpp release anchor", async () => {
  const github = fixtureGitHub();
  const release = await resolveStableLlamaRelease(github);
  assert.equal(release.tag_name, "b1234");
});

test("rejects GitHub assets without published digests", async () => {
  const github = fixtureGitHub();
  const wrapped = async (path) => {
    const value = structuredClone(await github(path));
    if (path.endsWith("/ollama/ollama/releases/latest")) delete value.assets[0].digest;
    return value;
  };
  await assert.rejects(
    buildRuntimeFeed({
      github: wrapped,
      fetchImpl: fixtureFetch(),
      resolveBundle: async () => assert.fail("bundle should not be reached"),
    }),
    /digest/,
  );
});

test("signs the exact feed payload and rejects tampering", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const privateDer = privateKey.export({ format: "der", type: "pkcs8" });
  const publicDer = publicKey.export({ format: "der", type: "spki" });
  const seed = privateDer.subarray(-32).toString("base64");
  const publicRaw = publicDer.subarray(-32).toString("base64");
  const feed = await buildRuntimeFeed({
    github: fixtureGitHub(),
    fetchImpl: fixtureFetch(),
    resolveBundle: async () => ({
      url: "https://github.com/cloudstack-llc/catalogs/releases/download/runtime-bundle-b1234/cuda.zip",
      sha256: sha("d"),
      sizeBytes: 123,
      archiveFormat: "zip",
    }),
  });
  const signed = signRuntimeFeed(feed, seed, "test-key");
  assert.equal(verifySignedRuntimeFeed(signed, publicRaw, "stable").signature.keyId, "test-key");
  const tampered = signed.replace("v1.2.3", "v1.2.4");
  assert.throws(() => verifySignedRuntimeFeed(tampered, publicRaw, "stable"), /does not verify/);
  const reformatted = JSON.stringify(JSON.parse(signed), null, 2);
  assert.throws(() => verifySignedRuntimeFeed(reformatted, publicRaw, "stable"), /canonical serialization/);
});

const bundle = async () => ({
  url: "https://github.com/cloudstack-llc/catalogs/releases/download/runtime-bundle-b1234/cuda.zip",
  sha256: sha("d"),
  sizeBytes: 123,
  archiveFormat: "zip",
});

test("lists Apple Foundation Models only on enabled channels once published", async () => {
  const dev = await buildRuntimeFeed({
    github: fixtureGitHub(),
    fetchImpl: fixtureFetch({ foundationModelsPublished: true }),
    resolveBundle: bundle,
    channel: "dev",
  });
  const afm = dev.releases.find((release) => release.runtimeId === "foundationmodels");
  // The dev channel lists the dev publish, pinned by SHA-256.
  assert.equal(afm.artifacts[0].url, "https://nexus-assets.msty.ai/msty-nexus/runtime/foundationmodels/latest/dev/msty-nexus-afm.tgz");
  assert.equal(afm.artifacts[0].executablePath, "msty-nexus-afm_0.1.0_darwin_arm64/msty-nexus-afm");
  assert.equal(afm.artifacts[0].backend, "automatic");

  const unpublished = await buildRuntimeFeed({ github: fixtureGitHub(), fetchImpl: fixtureFetch(), resolveBundle: bundle, channel: "dev" });
  assert.equal(unpublished.releases.length, 3);

  const stable = await buildRuntimeFeed({
    github: fixtureGitHub(),
    fetchImpl: fixtureFetch({ foundationModelsPublished: true }),
    resolveBundle: bundle,
    channel: "stable",
  });
  assert.equal(stable.releases.some((release) => release.runtimeId === "foundationmodels"), false);
  const tampered = structuredClone(dev);
  for (const release of tampered.releases) release.channel = "stable";
  assert.throws(() => validateRuntimeFeed(tampered, "stable"), /not enabled for the stable channel/);
});

test("staging takes the MLX dev publish only while it is newer than production", async () => {
  const mlx = async (channel, mlxDev) => {
    const feed = await buildRuntimeFeed({ github: fixtureGitHub(), fetchImpl: fixtureFetch({ mlxDev }), resolveBundle: bundle, channel });
    return feed.releases.find((release) => release.runtimeId === "mlx");
  };
  const prodURL = "https://nexus-assets.msty.ai/msty-nexus/runtime/mlx/0.6.2/msty-nexus-mlx.tgz";

  const newer = await mlx("dev", "0.6.3");
  assert.equal(newer.runtimeVersion, "0.6.3");
  assert.equal(newer.artifacts[0].url, "https://nexus-assets.msty.ai/msty-nexus/runtime/mlx/latest/dev/msty-nexus-mlx.tgz");
  assert.equal(newer.artifacts[0].sha256, sha("b"));
  assert.equal(newer.artifacts[0].executablePath, "msty-nexus-mlx_0.6.3_darwin_arm64/msty-nexus-mlx");

  // A dev upload at or below production, or none at all, leaves production.
  for (const mlxDev of ["0.6.2", "0.6.1", "0.6.2-rc.1", "missing"]) {
    const kept = await mlx("dev", mlxDev);
    assert.equal(kept.runtimeVersion, "0.6.2", mlxDev);
    assert.equal(kept.artifacts[0].url, prodURL, mlxDev);
  }

  // Production Macs never see the dev publish.
  const stable = await mlx("stable", "0.6.3");
  assert.equal(stable.artifacts[0].url, prodURL);
});

const build = (options) => buildRuntimeFeed({
  github: fixtureGitHub(),
  resolveBundle: bundle,
  ...options,
});
const runtimeIds = (feed) => feed.releases.map((release) => release.runtimeId);

test("v2 never lists the image runtime, even when it is published", async () => {
  for (const channel of ["stable", "dev"]) {
    const published = fixtureFetch({ foundationModelsPublished: true, images: "published" });
    const fetchImpl = async (url, options) => {
      assert.equal(url.includes("/images/"), false, "v2 must not ask for the image runtime");
      return published(url, options);
    };
    const v2 = await build({ fetchImpl, channel });
    assert.equal(runtimeIds(v2).includes("images"), false);

    // Without the image runtime, v3 has the same entries as v2.
    const v3 = await build({ fetchImpl: fixtureFetch({ foundationModelsPublished: true }), channel, feedVersion: 3 });
    assert.deepEqual(v3.releases.map(({ publishedAt: _, ...rest }) => rest), v2.releases.map(({ publishedAt: _, ...rest }) => rest));
  }
});

test("the v2 validator refuses a feed that lists the image runtime", async () => {
  const { privateKey, publicKey } = generateKeyPairSync("ed25519");
  const seed = privateKey.export({ format: "der", type: "pkcs8" }).subarray(-32).toString("base64");
  const publicRaw = publicKey.export({ format: "der", type: "spki" }).subarray(-32).toString("base64");
  const v3 = await build({ fetchImpl: fixtureFetch({ images: "published" }), feedVersion: 3 });

  assert.throws(() => validateRuntimeFeed(v3, "stable"), /unsupported runtime images in a v2 feed/);
  assert.throws(() => signRuntimeFeed(v3, seed, "test-key"), /unsupported runtime images in a v2 feed/);
  const signed = signRuntimeFeed(v3, seed, "test-key", { feedVersion: 3 });
  assert.throws(() => verifySignedRuntimeFeed(signed, publicRaw, "stable"), /unsupported runtime images in a v2 feed/);
  assert.equal(verifySignedRuntimeFeed(signed, publicRaw, "stable", { feedVersion: 3 }).feed.releases.length, 4);

  const unknown = structuredClone(v3);
  unknown.releases[3].runtimeId = "whisper";
  assert.throws(() => validateRuntimeFeed(unknown, "stable", { feedVersion: 3 }), /unsupported runtime whisper/);
  await assert.rejects(build({ fetchImpl: fixtureFetch(), feedVersion: 4 }), /runtime feed version/);
});

test("v3 lists the image runtime when its manifest exists", async () => {
  const stable = await build({ fetchImpl: fixtureFetch({ images: "published" }), feedVersion: 3 });
  assert.deepEqual(runtimeIds(stable), ["ollama", "llamacpp", "mlx", "images"]);
  // The stable channel points at the immutable versioned copy.
  const url = "https://nexus-assets.msty.ai/msty-nexus/runtime/images/0.1.0/msty-nexus-images.tgz";
  assert.deepEqual(stable.releases[3], {
    runtimeId: "images",
    channel: "stable",
    runtimeVersion: "0.1.0",
    publishedAt: stable.generatedAt,
    source: { type: "msty_asset", url },
    artifacts: [{
      os: "darwin",
      arch: "arm64",
      backend: "metal",
      url,
      sha256: sha("f"),
      sizeBytes: 41000000,
      archiveFormat: "tar.gz",
      executablePath: "msty-nexus-images_0.1.0_darwin_arm64/msty-nexus-images",
    }],
  });

  // The dev channel lists the dev publish, pinned by SHA-256.
  const dev = await build({ fetchImpl: fixtureFetch({ images: "published" }), channel: "dev", feedVersion: 3 });
  const images = dev.releases.find((release) => release.runtimeId === "images");
  assert.equal(images.artifacts[0].url, "https://nexus-assets.msty.ai/msty-nexus/runtime/images/latest/dev/msty-nexus-images.tgz");
  assert.equal(images.source.url, images.artifacts[0].url);
});

test("v3 leaves the image runtime out only when its manifest is missing", async () => {
  const missing = await build({ fetchImpl: fixtureFetch(), feedVersion: 3 });
  assert.deepEqual(runtimeIds(missing), ["ollama", "llamacpp", "mlx"]);

  // Published to the dev prefix only: dev lists it, stable does not.
  const published = fixtureFetch({ images: "published" });
  const devOnly = async (url, options) =>
    url.includes("/images/") && !url.includes("/images/latest/dev/")
      ? new Response(null, { status: 404 })
      : published(url, options);
  assert.equal(runtimeIds(await build({ fetchImpl: devOnly, channel: "dev", feedVersion: 3 })).includes("images"), true);
  assert.equal(runtimeIds(await build({ fetchImpl: devOnly, channel: "stable", feedVersion: 3 })).includes("images"), false);

  await assert.rejects(build({ fetchImpl: fixtureFetch({ images: "malformed" }), feedVersion: 3 }), /Image runtime manifest identity is invalid/);
  await assert.rejects(build({ fetchImpl: fixtureFetch({ images: "no-checksum" }), feedVersion: 3 }), /Image runtime checksum file/);
  await assert.rejects(build({ fetchImpl: fixtureFetch({ images: "error", imagesStatus: 403 }), feedVersion: 3 }), /HTTP 403/);
});

test("v3 lists the trainer from each channel's publish; v2 never asks", async () => {
  const published = fixtureFetch({ trainer: "published" });
  const artifact = (url) => [{
    os: "darwin",
    arch: "arm64",
    backend: "metal",
    url,
    sha256: sha("c"),
    sizeBytes: 126000000,
    archiveFormat: "tar.gz",
    executablePath: "bin/msty-nexus-trainer",
  }];
  const dev = await build({ fetchImpl: published, channel: "dev", feedVersion: 3 });
  const trainer = dev.releases.find((release) => release.runtimeId === "trainer");
  assert.deepEqual(trainer.artifacts, artifact("https://nexus-assets.msty.ai/msty-nexus/runtime/trainer/latest/dev/msty-nexus-trainer.tgz"));
  assert.equal(trainer.runtimeVersion, "0.2.0-dev.1");

  // Stable reads latest/ and points at the immutable versioned copy.
  const asked = [];
  const stableFetch = async (target, options) => {
    if (target.includes("/trainer/")) asked.push(target);
    return published(target, options);
  };
  const stable = await build({ fetchImpl: stableFetch, channel: "stable", feedVersion: 3 });
  const stableTrainer = stable.releases.find((release) => release.runtimeId === "trainer");
  assert.deepEqual(stableTrainer.artifacts, artifact("https://nexus-assets.msty.ai/msty-nexus/runtime/trainer/0.2.0-dev.1/msty-nexus-trainer.tgz"));
  assert.equal(stableTrainer.source.url, stableTrainer.artifacts[0].url);
  assert.equal(asked.some((url) => url.includes("/latest/dev/")), false);
  validateRuntimeFeed(stable, "stable", { feedVersion: 3 });

  for (const channel of ["dev", "stable"]) {
    const fetchImpl = async (target, options) => {
      assert.equal(target.includes("/trainer/"), false, `${channel} v2 must not ask for the trainer`);
      return published(target, options);
    };
    assert.equal(runtimeIds(await build({ fetchImpl, channel, feedVersion: 2 })).includes("trainer"), false);
  }

  for (const channel of ["dev", "stable"]) {
    assert.equal(runtimeIds(await build({ fetchImpl: fixtureFetch(), channel, feedVersion: 3 })).includes("trainer"), false);
  }
  await assert.rejects(build({ fetchImpl: fixtureFetch({ trainer: "malformed" }), channel: "dev", feedVersion: 3 }), /Trainer runtime manifest identity is invalid/);
  assert.throws(() => validateRuntimeFeed(dev, "dev"), /unsupported runtime trainer in a v2 feed/);
});

test("v3 lists the Metal image engine as images-fast from each channel's publish; v2 never asks", async () => {
  const published = fixtureFetch({ imagesFast: "published" });
  const dev = await build({ fetchImpl: published, channel: "dev", feedVersion: 3 });
  const fast = dev.releases.find((release) => release.runtimeId === "images-fast");
  const artifact = (url) => [{
    os: "darwin",
    arch: "arm64",
    backend: "nnc",
    url,
    sha256: sha("d"),
    sizeBytes: 4200000,
    archiveFormat: "tar.gz",
    executablePath: "msty-nexus-images-nnc_0.1.0_darwin_arm64/msty-nexus-images-nnc",
  }];
  assert.deepEqual(fast.artifacts, artifact("https://nexus-assets.msty.ai/msty-nexus/runtime/images-nnc/latest/dev/msty-nexus-images-nnc.tgz"));
  assert.equal(fast.runtimeVersion, "0.1.0");

  // Stable reads latest/ and points at the immutable versioned copy.
  const asked = [];
  const stableFetch = async (target, options) => {
    if (target.includes("/images-nnc/")) asked.push(target);
    return published(target, options);
  };
  const stable = await build({ fetchImpl: stableFetch, channel: "stable", feedVersion: 3 });
  const stableFast = stable.releases.find((release) => release.runtimeId === "images-fast");
  assert.deepEqual(stableFast.artifacts, artifact("https://nexus-assets.msty.ai/msty-nexus/runtime/images-nnc/0.1.0/msty-nexus-images-nnc.tgz"));
  assert.equal(asked.some((url) => url.includes("/latest/dev/")), false);

  for (const channel of ["dev", "stable"]) {
    const fetchImpl = async (target, options) => {
      assert.equal(target.includes("/images-nnc/"), false, `${channel} v2 must not ask for the Metal image engine`);
      return published(target, options);
    };
    assert.equal(runtimeIds(await build({ fetchImpl, channel, feedVersion: 2 })).includes("images-fast"), false);
  }

  for (const channel of ["dev", "stable"]) {
    assert.equal(runtimeIds(await build({ fetchImpl: fixtureFetch(), channel, feedVersion: 3 })).includes("images-fast"), false);
  }
  await assert.rejects(build({ fetchImpl: fixtureFetch({ imagesFast: "malformed" }), channel: "dev", feedVersion: 3 }), /Metal image runtime manifest identity is invalid/);
  assert.throws(() => validateRuntimeFeed(dev, "dev"), /unsupported runtime images-fast in a v2 feed/);
  const nncInV2 = structuredClone(dev);
  nncInV2.releases = nncInV2.releases.filter((release) => ["ollama", "llamacpp", "mlx"].includes(release.runtimeId));
  nncInV2.releases.find((release) => release.runtimeId === "mlx").artifacts[0].backend = "nnc";
  assert.throws(() => validateRuntimeFeed(nncInV2, "dev"), /backend nnc is not allowed in a v2 feed/);
});
