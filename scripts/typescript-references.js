/***************************************************************************************
 * Copyright (c) 2020 Ericsson and others.
 *
 * Licensed under the MIT license. See LICENSE file in the project root for details.
 ***************************************************************************************/
// Note: copied from
// https://github.com/eclipse-cdt-cloud/theia-trace-extension/blob/v0.7.2/scripts/typescript-references.js

const cp = require('child_process')
const fs = require('fs')
const jsonc = require('jsonc-parser')
const path = require('path')

/** @type {jsonc.ParseOptions} */
const parseOptions = {
    allowTrailingComma: true,
    allowEmptyContent: true,
}

/** @type {jsonc.FormattingOptions} */
const formattingOptions = {
    insertFinalNewline: true,
    insertSpaces: true,
    tabSize: 4,
}

main().catch(error => {
    console.error(error)
    process.exitCode = 1
})

async function main() {
    const projectCwd = path.resolve(__dirname, '..')
    // `npm query .workspace` lists every workspace package; each entry has its
    // `name`, on-disk `realpath` and the parsed dependency fields of its package.json.
    /** @type {NpmWorkspace[]} */
    const queried = JSON.parse(
        cp.execSync('npm query .workspace', { cwd: projectCwd }).toString()
    )
    const workspaces = queried.filter(pkg => pkg.name)
    /** @type {Set<string>} */
    const workspaceNames = new Set(workspaces.map(pkg => pkg.name))
    // The monorepo root references every workspace.
    workspaces.push({
        name: 'monorepo',
        realpath: projectCwd,
        dependencies: Object.fromEntries([...workspaceNames].map(name => [name, '*'])),
    })
    /** @type {Map<string, string>} workspace name -> absolute location */
    const locations = new Map(workspaces.map(pkg => [pkg.name, pkg.realpath]))

    await Promise.all(workspaces.map(async pkg => {
        const tsconfigPath = path.join(pkg.realpath, 'tsconfig.json')
        let tsconfigText
        try {
            tsconfigText = await fs.promises.readFile(tsconfigPath, 'utf8')
        } catch {
            return // not a TypeScript project
        }
        /** @type {jsonc.ParseError[]} */
        const errors = []
        const tsconfig = jsonc.parseTree(tsconfigText, errors, parseOptions)
        if (errors.length > 0) {
            throw new Error(`Parse Error in ${tsconfigPath}:\n${errors
                .map(error => `  ${jsonc.printParseErrorCode(error.error)} at offset: ${error.offset}, length: ${error.length}`)
                .join('\n')
            }`)
        }
        const allDeps = {
            ...pkg.dependencies,
            ...pkg.devDependencies,
            ...pkg.peerDependencies,
            ...pkg.optionalDependencies,
        }
        const expected = Object.keys(allDeps)
            .filter(dep => workspaceNames.has(dep) && locations.has(dep))
            .sort()
            .map(dep => ({
                path: ensurePosixLike(path.relative(pkg.realpath, locations.get(dep)))
            }))
        const references = jsonc.findNodeAtLocation(tsconfig, ['references'])
        if (!references || JSON.stringify(expected) !== JSON.stringify(jsonc.getNodeValue(references))) {
            const edits = jsonc.modify(tsconfigText, ['references'], expected, { formattingOptions })
            const updated = jsonc.applyEdits(tsconfigText, edits)
            await fs.promises.writeFile(tsconfigPath, updated, 'utf8')
        }
    }))
}

/**
 * @typedef {object} NpmWorkspace Subset of an `npm query` result entry.
 * @property {string} name
 * @property {string} realpath absolute path of the workspace
 * @property {Record<string, string>} [dependencies]
 * @property {Record<string, string>} [devDependencies]
 * @property {Record<string, string>} [peerDependencies]
 * @property {Record<string, string>} [optionalDependencies]
 */

/**
 * @param {string} what
 * @returns {string}
 */
function ensurePosixLike(what) {
    return process.platform === 'win32'
        ? what.replace(/\\/g, '/')
        : what
}
