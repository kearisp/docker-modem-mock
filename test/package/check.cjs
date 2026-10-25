// Runs in a project where the packed package is installed, see .github/workflows/test.yml
const assert = require("assert");
const fs = require("fs");
const Path = require("path");
const mock = require("docker-modem-mock");


assert.deepStrictEqual(Object.keys(mock).sort(), ["FileSystem", "Fixtures", "ModemMock", "ModemRecorder"]);

const root = Path.join(__dirname, "node_modules/docker-modem-mock");

assert.deepStrictEqual(fs.readdirSync(root).sort(), ["LICENSE", "README.md", "lib", "package.json"]);

const extra = fs.readdirSync(Path.join(root, "lib"), {recursive: true}).filter((file) => {
    return /\.spec\.|\.tsbuildinfo$/.test(file);
});

assert.deepStrictEqual(extra, []);
