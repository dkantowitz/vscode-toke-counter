import * as vscode from 'vscode';
import * as crypto from 'crypto';
import Anthropic from '@anthropic-ai/sdk';

interface CacheEntry {
    tokens: number;
    hash: string;
}

let statusBarItem: vscode.StatusBarItem;
const exactCache = new Map<string, CacheEntry>();
let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let activeRequest: Promise<void> | null = null;

function estimateTokens(text: string): number {
    return Math.ceil(text.length / 3.5);
}

function hashContent(text: string): string {
    return crypto.createHash('md5').update(text).digest('hex');
}

function getApiKey(): string | undefined {
    const config = vscode.workspace.getConfiguration('tokenCounter');
    const fromSettings = config.get<string>('anthropicApiKey');
    return (fromSettings && fromSettings.trim()) ? fromSettings.trim() : process.env['ANTHROPIC_API_KEY'];
}

async function countExactTokens(text: string): Promise<number | null> {
    const apiKey = getApiKey();
    if (!apiKey) return null;

    const config = vscode.workspace.getConfiguration('tokenCounter');
    const model = config.get<string>('model') || 'claude-sonnet-4-6';

    try {
        const client = new Anthropic({ apiKey });
        const response = await client.messages.countTokens({
            model,
            messages: [{ role: 'user', content: text }],
        });
        return response.input_tokens;
    } catch (err) {
        console.error('[token-counter] API error:', err);
        return null;
    }
}

async function fetchExactAndUpdate(filePath: string, text: string, hash: string): Promise<void> {
    statusBarItem.text = '$(loading~spin) counting...';
    statusBarItem.show();

    const exact = await countExactTokens(text);

    // Only update if still the same active file
    const currentEditor = vscode.window.activeTextEditor;
    if (!currentEditor || currentEditor.document.uri.fsPath !== filePath) return;

    if (exact !== null) {
        exactCache.set(filePath, { tokens: exact, hash });
        statusBarItem.text = `$(symbol-numeric) ${exact.toLocaleString()} tokens`;
        statusBarItem.tooltip = 'Exact token count (Anthropic API). Click to refresh.';
    } else {
        const estimate = estimateTokens(text);
        statusBarItem.text = `$(symbol-numeric) ~${estimate.toLocaleString()} tokens`;
        statusBarItem.tooltip = 'Estimated token count. Set tokenCounter.anthropicApiKey for exact counts.';
    }
    statusBarItem.show();
}

async function updateStatusBar(editor: vscode.TextEditor | undefined): Promise<void> {
    if (!editor) {
        statusBarItem.hide();
        return;
    }

    const doc = editor.document;
    const text = doc.getText();
    const filePath = doc.uri.fsPath;
    const hash = hashContent(text);

    // Serve from cache if content unchanged
    const cached = exactCache.get(filePath);
    if (cached && cached.hash === hash) {
        statusBarItem.text = `$(symbol-numeric) ${cached.tokens.toLocaleString()} tokens`;
        statusBarItem.tooltip = 'Exact token count (Anthropic API). Click to refresh.';
        statusBarItem.show();
        return;
    }

    // Show estimate immediately
    const estimate = estimateTokens(text);
    statusBarItem.text = `$(symbol-numeric) ~${estimate.toLocaleString()} tokens`;
    statusBarItem.tooltip = 'Estimated token count. Click for exact count via Anthropic API.';
    statusBarItem.show();

    // Auto-fetch exact count if configured
    const config = vscode.workspace.getConfiguration('tokenCounter');
    if (config.get<boolean>('autoExact') && getApiKey()) {
        activeRequest = fetchExactAndUpdate(filePath, text, hash);
        await activeRequest;
        activeRequest = null;
    }
}

export function activate(context: vscode.ExtensionContext): void {
    statusBarItem = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Right, 100);
    statusBarItem.command = 'tokenCounter.countExact';
    context.subscriptions.push(statusBarItem);

    context.subscriptions.push(
        vscode.window.onDidChangeActiveTextEditor(editor => updateStatusBar(editor)),

        vscode.workspace.onDidChangeTextDocument(event => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || editor.document !== event.document) return;

            // Update estimate with debounce so it doesn't lag while typing
            if (debounceTimer) clearTimeout(debounceTimer);
            debounceTimer = setTimeout(() => {
                const text = editor.document.getText();
                const estimate = estimateTokens(text);
                // Only show estimate if no exact cache entry matches current content
                const hash = hashContent(text);
                const cached = exactCache.get(editor.document.uri.fsPath);
                if (cached && cached.hash === hash) return;
                statusBarItem.text = `$(symbol-numeric) ~${estimate.toLocaleString()} tokens`;
                statusBarItem.tooltip = 'Estimated token count. Click for exact count via Anthropic API.';
                statusBarItem.show();
            }, 300);
        }),

        vscode.workspace.onDidSaveTextDocument(doc => {
            const editor = vscode.window.activeTextEditor;
            if (!editor || editor.document !== doc) return;

            // Invalidate cache on save so stale exact counts aren't shown
            exactCache.delete(doc.uri.fsPath);

            const config = vscode.workspace.getConfiguration('tokenCounter');
            if (config.get<boolean>('autoExact') && getApiKey()) {
                const text = doc.getText();
                const hash = hashContent(text);
                fetchExactAndUpdate(doc.uri.fsPath, text, hash);
            } else {
                updateStatusBar(editor);
            }
        })
    );

    context.subscriptions.push(
        vscode.commands.registerCommand('tokenCounter.countExact', async () => {
            const editor = vscode.window.activeTextEditor;
            if (!editor) return;

            if (!getApiKey()) {
                const action = await vscode.window.showWarningMessage(
                    'No Anthropic API key found. Set tokenCounter.anthropicApiKey in settings or the ANTHROPIC_API_KEY environment variable.',
                    'Open Settings'
                );
                if (action === 'Open Settings') {
                    vscode.commands.executeCommand('workbench.action.openSettings', 'tokenCounter.anthropicApiKey');
                }
                return;
            }

            const text = editor.document.getText();
            const hash = hashContent(text);
            exactCache.delete(editor.document.uri.fsPath);
            await fetchExactAndUpdate(editor.document.uri.fsPath, text, hash);
        }),

        vscode.commands.registerCommand('tokenCounter.clearCache', () => {
            exactCache.clear();
            vscode.window.showInformationMessage('Token count cache cleared.');
            updateStatusBar(vscode.window.activeTextEditor);
        })
    );

    updateStatusBar(vscode.window.activeTextEditor);
}

export function deactivate(): void {}
