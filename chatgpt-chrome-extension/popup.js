document.addEventListener('DOMContentLoaded', function() {
    const statusDiv = document.getElementById('status');
    const testBtn = document.getElementById('testBtn');
    const reconnectBtn = document.getElementById('reconnectBtn');

    chrome.runtime.sendMessage({action: "checkConnection"}, function(response) {
        updateStatus(response);
    });

    testBtn.addEventListener('click', function() {
        chrome.tabs.query({url: "https://chat.openai.com/*"}, function(tabs) {
            if (tabs.length > 0) {
                chrome.tabs.sendMessage(tabs[0].id, {action: "test"}, function(response) {
                    alert(response ? JSON.stringify(response) : 'No response from content script');
                });
            } else {
                alert('No ChatGPT tab found');
            }
        });
    });

    reconnectBtn.addEventListener('click', function() {
        chrome.runtime.sendMessage({action: "reconnect"}, function() {
            setTimeout(() => {
                chrome.runtime.sendMessage({action: "checkConnection"}, updateStatus);
            }, 1000);
        });
    });

    function updateStatus(response) {
        if (response.connected && response.readyState === 1) {
            statusDiv.textContent = 'Connected to WebSocket server';
            statusDiv.className = 'status connected';
        } else {
            statusDiv.textContent = 'Disconnected from WebSocket server';
            statusDiv.className = 'status disconnected';
        }
    }
}); 