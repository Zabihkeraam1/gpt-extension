console.log('✅ ChatGPT content script loaded');

let currentRequestId = null;
let responseObserver = null;

function setupResponseObserver(requestId, clientId) {
    return new Promise((resolve, reject) => {
        let responseTimeout = null;
        let maxWaitTime = 60000;
        let startTime = Date.now();

        if (responseObserver) {
            responseObserver.disconnect();
        }

        const checkForResponse = () => {
            console.log('Looking for response elements...');
            
            const responseSelectors = [
                '[data-testid^="conversation-turn"]:last-child',
                '[class*="response"]:last-child',
                '[class*="message"]:last-child:not([class*="user"])',
                '.markdown:last-child',
                '.prose:last-child',
                '[data-message-author-role="assistant"]:last-child',
                'div[class*="assistant"]:last-child'
            ];

            for (const selector of responseSelectors) {
                const elements = document.querySelectorAll(selector);
                if (elements.length > 0) {
                    const lastElement = elements[elements.length - 1];
                    
                    const responseText = extractResponseText(lastElement);
                    
                    if (responseText && responseText.length > 10) {
                        console.log('✅ Response found:', responseText.substring(0, 100) + '...');
                        
                        const isComplete = checkIfResponseComplete(lastElement);
                        
                        if (isComplete) {
                            clearTimeout(responseTimeout);
                            if (responseObserver) {
                                responseObserver.disconnect();
                            }
                            resolve(responseText);
                            return true;
                        }
                    }
                }
            }
            return false;
        };

        responseObserver = new MutationObserver((mutations) => {
            for (const mutation of mutations) {
                if (mutation.addedNodes.length > 0 || mutation.type === 'characterData') {
                    if (checkForResponse()) {
                        break;
                    }
                }
            }
        });

        responseObserver.observe(document.body, {
            childList: true,
            subtree: true,
            characterData: true,
            attributes: false
        });

        if (checkForResponse()) {
            return;
        }

        responseTimeout = setTimeout(() => {
            responseObserver.disconnect();
            reject(new Error('Response timeout after 60 seconds'));
        }, maxWaitTime);

        const periodicCheck = setInterval(() => {
            if (Date.now() - startTime > maxWaitTime) {
                clearInterval(periodicCheck);
                return;
            }
            
            if (checkForResponse()) {
                clearInterval(periodicCheck);
            }
        }, 1000);
    });
}

function extractResponseText(element) {
    try {
        const textSelectors = [
            '.markdown',
            '.prose',
            '[class*="message"]',
            '[class*="content"]',
            'p, div, span'
        ];
        
        let bestText = '';
        
        for (const selector of textSelectors) {
            const elements = element.querySelectorAll(selector);
            for (const el of elements) {
                const text = el.textContent?.trim() || '';
                if (text.length > bestText.length) {
                    bestText = text;
                }
            }
        }
        
        if (!bestText && element.textContent) {
            bestText = element.textContent.trim();
        }
        
        return bestText;
    } catch (error) {
        console.error('Error extracting response text:', error);
        return '';
    }
}

function checkIfResponseComplete(element) {
    const loadingSelectors = [
        '[class*="loading"]',
        '[class*="spinner"]',
        '.animate-spin',
        '[aria-busy="true"]'
    ];
    
    for (const selector of loadingSelectors) {
        if (element.querySelector(selector)) {
            return false;
        }
    }
    
    const text = extractResponseText(element);
    if (text) {
        const endsWithPunctuation = /[.!?。！？]$/.test(text.trim());
        const hasReasonableLength = text.length > 50;
        
        return endsWithPunctuation && hasReasonableLength;
    }
    
    return false;
}

async function sendToChatGPT(message, requestId, clientId) {
    console.log('Looking for ChatGPT elements...');
    
    let textarea = null;
    let sendButton = null;
    let attempts = 0;
    const maxAttempts = 15;

    while (attempts < maxAttempts && (!textarea || !sendButton)) {
        attempts++;
        console.log(`Attempt ${attempts} to find elements...`);

        const inputSelectors = [
            '#prompt-textarea',
            '[contenteditable="true"]',
            '[role="textbox"]',
            '.ProseMirror',
            'div[data-testid*="input"]'
        ];
        
        const buttonSelectors = [
            'button[data-testid="send-button"]',
            'button[aria-label="Send message"]',
            'button[aria-label="Send"]',
            'button[aria-label*="Send" i]',
            'button:has(svg)',
            'button[class*="send"]'
        ];
        
        for (const selector of inputSelectors) {
            const element = document.querySelector(selector);
            if (element) {
                textarea = element;
                console.log('Found input with selector:', selector);
                break;
            }
        }
        
        for (const selector of buttonSelectors) {
            const elements = document.querySelectorAll(selector);
            for (const element of elements) {
                const ariaLabel = element.getAttribute('aria-label') || '';
                const dataTestId = element.getAttribute('data-testid') || '';
                const hasSendSvg = element.querySelector('svg');
                
                if (element && !element.disabled && 
                    (ariaLabel.includes('Send') || 
                     dataTestId.includes('send') ||
                     hasSendSvg)) {
                    sendButton = element;
                    console.log('Found button with selector:', selector, 
                               'aria-label:', ariaLabel,
                               'data-testid:', dataTestId,
                               'disabled:', sendButton.disabled);
                    break;
                }
            }
            if (sendButton) break;
        }

        if (!textarea || !sendButton) {
            await new Promise(resolve => setTimeout(resolve, 500));
        }
    }

    if (!textarea) {
        throw new Error("Could not find ChatGPT input field after " + maxAttempts + " attempts");
    }
    
    if (!sendButton) {
        throw new Error("Could not find send button after " + maxAttempts + " attempts");
    }
    
    if (sendButton.disabled) {
        throw new Error("Send button is disabled - please wait for previous response to complete");
    }
    
    console.log('Found elements - Input:', textarea.tagName, 'Button:', sendButton.tagName);
    
    try {
        // Clear any previous input
        if (textarea.isContentEditable) {
            textarea.focus();
            const selection = window.getSelection();
            const range = document.createRange();
            range.selectNodeContents(textarea);
            selection.removeAllRanges();
            selection.addRange(range);
            document.execCommand('delete');
            document.execCommand('insertText', false, message);
        } else {
            textarea.focus();
            textarea.value = message;
            textarea.dispatchEvent(new Event('input', { bubbles: true }));
        }
        
        await new Promise(resolve => setTimeout(resolve, 1000));
        
        if (sendButton.disabled) {
            throw new Error("Send button became disabled after entering text");
        }
        
        console.log('Clicking send button...');
        sendButton.click();
        
        console.log('Waiting for ChatGPT response...');
        const response = await setupResponseObserver(requestId, clientId);
        
        console.log('✅ Response received:', response.substring(0, 100) + '...');
        return response;
        
    } catch (error) {
        console.error('Error:', error);
        throw error;
    }
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
    console.log('Content script received:', request.action);

    if (request.action === "processRequest") {
        const { message, requestId, clientId } = request.data;
        
        console.log('Processing request:', requestId);
        
        (async () => {
            try {
                if (!message) {
                    throw new Error("No message provided");
                }
                
                const response = await sendToChatGPT(message, requestId, clientId);
                
                sendResponse({
                    success: true,
                    response: response,
                    requestId: requestId,
                    clientId: clientId
                });
                
            } catch (error) {
                console.error('Error:', error);
                
                sendResponse({
                    success: false,
                    error: error.message,
                    requestId: requestId,
                    clientId: clientId
                });
            }
        })();
        
        return true;
    }

    if (request.action === "test") {
        const sendButton = document.querySelector('button[data-testid="send-button"], button[aria-label*="Send" i]');
        const input = document.querySelector('#prompt-textarea, [contenteditable="true"]');
        
        sendResponse({ 
            success: true, 
            message: "Content script test",
            sendButtonFound: !!sendButton,
            sendButtonDisabled: sendButton ? sendButton.disabled : null,
            inputFound: !!input
        });
    }

    return true;
});

console.log('Content script loaded successfully');
chrome.runtime.sendMessage({ 
    action: "contentScriptReady",
    message: "Content script is ready"
});