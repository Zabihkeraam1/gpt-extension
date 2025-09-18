let ws = null;
let chatTabId = null;
let isConnected = false;
let reconnectAttempts = 0;
const maxReconnectAttempts = 10;

async function ensureContentScript(tabId) {
    return new Promise((resolve, reject) => {
        chrome.tabs.sendMessage(tabId, { action: "test" }, (response) => {
            if (!chrome.runtime.lastError && response) {
                console.log('Content script is already loaded');
                resolve(true);
                return;
            }

            console.log('Injecting content script...');
            chrome.scripting.executeScript({
                target: { tabId: tabId },
                files: ['content.js']
            }, (results) => {
                if (chrome.runtime.lastError) {
                    reject(new Error('Failed to inject content script: ' + chrome.runtime.lastError.message));
                    return;
                }
                
                const waitForReady = setInterval(() => {
                    chrome.tabs.sendMessage(tabId, { action: "test" }, (response) => {
                        if (!chrome.runtime.lastError && response) {
                            clearInterval(waitForReady);
                            console.log('Content script is now ready');
                            resolve(true);
                        }
                    });
                }, 500);

                setTimeout(() => {
                    clearInterval(waitForReady);
                    reject(new Error('Content script timeout'));
                }, 10000);
            });
        });
    });
}

async function createNewChatGPTTab() {
    console.log('Creating new ChatGPT tab...');
    
    if (chatTabId) {
        try {
            await chrome.tabs.remove(chatTabId);
            console.log('Closed previous tab:', chatTabId);
        } catch (err) {
            console.log('Could not close previous tab:', err);
        }
        chatTabId = null;
    }

    let tab;
    try {
        tab = await chrome.tabs.create({ 
            url: "https://chatgpt.com/", 
            active: true
        });
    } catch (err) {
        console.log('chatgpt.com failed, trying chat.openai.com...');
        tab = await chrome.tabs.create({ 
            url: "https://chat.openai.com/", 
            active: true
        });
    }

    await new Promise((resolve) => {
        const listener = (tabId, changeInfo) => {
            if (tabId === tab.id && changeInfo.status === 'complete') {
                chrome.tabs.onUpdated.removeListener(listener);
                console.log('New tab loaded:', tab.id);
                resolve();
            }
        };
        chrome.tabs.onUpdated.addListener(listener);
    });

    await new Promise(resolve => setTimeout(resolve, 3000));

    chatTabId = tab.id;
    return chatTabId;
}

function connectWebSocket() {
    if (ws && (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING)) {
        return;
    }

    console.log('Connecting to WebSocket server...');
    ws = new WebSocket('ws://localhost:3000');

    ws.onopen = () => {
        console.log('✅ Connected to WebSocket server');
        isConnected = true;
        reconnectAttempts = 0;
        
        ws.send(JSON.stringify({
            type: 'extensionReady',
            message: 'Chrome extension connected and ready'
        }));
    }

    ws.onmessage = async (event) => {
        try {
            const msg = JSON.parse(event.data);
            console.log('Received WebSocket message:', msg.type);

            if (msg.type === 'processRequest') {
                const messageText = msg.data?.message || msg.message || msg.data?.prompt || msg.text || 'Hello, test message';
                const requestId = msg.timestamp || Date.now();
                const clientId = msg.data?.clientId || msg.clientId || 'default';

                console.log('Processing request:', messageText.substring(0, 50) + '...');

                try {
                    const tabId = await createNewChatGPTTab();
                    
                    await ensureContentScript(tabId);
                    
                    await new Promise(resolve => setTimeout(resolve, 2000));
                    
                    console.log('Sending message to content script...');
                    
                    const timeoutPromise = new Promise((_, reject) => {
                        setTimeout(() => reject(new Error('Content script response timeout')), 15000);
                    });
                    
                    const messagePromise = new Promise((resolve) => {
                        chrome.tabs.sendMessage(tabId, {
                            action: "processRequest",
                            data: { 
                                message: messageText,
                                requestId: requestId,
                                clientId: clientId
                            }
                        }, (response) => {
                            if (chrome.runtime.lastError) {
                                reject(new Error('Content script error: ' + chrome.runtime.lastError.message));
                            } else {
                                resolve(response);
                            }
                        });
                    });

                    const response = await Promise.race([messagePromise, timeoutPromise]);
                    
                    console.log('Content script response:', response);
                    
                    if (ws.readyState === WebSocket.OPEN) {
                        ws.send(JSON.stringify({
                            type: 'chatgptResponse',
                            data: response,
                            requestId: requestId,
                            clientId: clientId,
                            success: response ? response.success : false
                        }));
                    }

                } catch (err) {
                    console.error('Error processing request:', err);
                    if (ws.readyState === WebSocket.OPEN) {
                        ws.send(JSON.stringify({
                            type: 'chatgptResponse',
                            data: null,
                            error: err.message,
                            requestId: requestId,
                            clientId: clientId
                        }));
                    }
                }
            }
        } catch (err) {
            console.error('Error parsing WebSocket message:', err);
        }
    };

    ws.onclose = (event) => {
        console.log('WebSocket disconnected');
        isConnected = false;
        
        if (reconnectAttempts < maxReconnectAttempts) {
            const delay = Math.min(1000 * Math.pow(2, reconnectAttempts), 10000);
            setTimeout(connectWebSocket, delay);
            reconnectAttempts++;
        }
    };

    ws.onerror = (error) => {
        console.error('WebSocket error:', error);
        isConnected = false;
    };
}

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    console.log('Received message from content script:', message.action);

    if (message.action === "contentScriptReady") {
        console.log('✅ Content script is ready');
        
        if (ws && ws.readyState === WebSocket.OPEN) {
            ws.send(JSON.stringify({
                type: 'extensionReady',
                message: 'Content script loaded and ready'
            }));
        }
    }

    sendResponse({ received: true });
    return true;
});

connectWebSocket();

setInterval(() => {}, 1000 * 30);