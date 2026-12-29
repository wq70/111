// ============================================================
// init-event-bindingsA.js
// 事件绑定A：init() 函数前半段
// 从 init-and-state.js 约 2569~6030 行拆分
// 包含：世界书导入导出、角色创建、全局清理、音乐播放器事件、
//       聊天输入、表情包智能匹配、移动端控制台、世界书编辑器、
//       聊天消息点击事件、聊天设置弹窗、群成员设置等
// ============================================================

window.initEventBindingsA = async function(state, db) {
    // 参考并改写自 yxlforever/YYY：
    // https://github.com/yxlforever/YYY/commit/fb27ca3fafb9a38f6f9f91daabd457a290f0be19
    // 用途：避免同一页面生命周期内重复创建数百个事件监听器和样式节点。
    // 不改变现有按钮、入口、设置项与事件行为。
    if (window.__initEventBindingsAReady) return;
    window.__initEventBindingsAReady = true;

    // 从 window 获取全局变量
    const audioPlayer = window.audioPlayer;
    const musicState = window.musicState;
    
    initLanguage();

    // 弹窗模式的多选框 - 用于浏览器不兼容下拉框时的替代方案
    function showMultiselectPopup(title, sourceContainer, onChangeCallback) {
      // 移除已有弹窗
      const existing = document.getElementById('multiselect-popup-overlay');
      if (existing) existing.remove();

      const overlay = document.createElement('div');
      overlay.id = 'multiselect-popup-overlay';
      overlay.style.cssText = 'position:fixed;top:0;left:0;width:100%;height:100%;background:rgba(0,0,0,0.5);z-index:99999;display:flex;align-items:center;justify-content:center;';

      const popup = document.createElement('div');
      popup.style.cssText = 'background:var(--secondary-bg,#fff);border-radius:14px;width:85%;max-width:360px;max-height:70vh;display:flex;flex-direction:column;overflow:hidden;box-shadow:0 8px 32px rgba(0,0,0,0.25);';

      // 标题栏
      const header = document.createElement('div');
      header.style.cssText = 'padding:14px 16px;font-size:16px;font-weight:600;border-bottom:0.5px solid var(--border-color,#e0e0e0);text-align:center;color:var(--text-color,#333);';
      header.textContent = title;

      // 选项列表
      const listWrap = document.createElement('div');
      listWrap.style.cssText = 'flex:1;overflow-y:auto;padding:8px 0;';

      // 从源容器克隆所有checkbox选项
      const sourceLabels = sourceContainer.querySelectorAll('label');
      sourceLabels.forEach(srcLabel => {
        const srcCheckbox = srcLabel.querySelector('input[type="checkbox"]');
        if (!srcCheckbox) return;

        const item = document.createElement('div');
        item.style.cssText = 'display:flex;align-items:center;padding:12px 16px;cursor:pointer;transition:background 0.15s;';
        item.addEventListener('mouseenter', () => item.style.background = 'var(--hover-bg,#f5f5f5)');
        item.addEventListener('mouseleave', () => item.style.background = 'transparent');

        const checkbox = document.createElement('div');
        const isChecked = srcCheckbox.checked;
        checkbox.style.cssText = `width:22px;height:22px;border-radius:6px;border:2px solid ${isChecked ? 'var(--accent-color,#007aff)' : '#ccc'};margin-right:12px;display:flex;align-items:center;justify-content:center;flex-shrink:0;transition:all 0.15s;${isChecked ? 'background:var(--accent-color,#007aff);' : ''}`;
        checkbox.innerHTML = isChecked ? '<span style="color:#fff;font-size:14px;">✓</span>' : '';

        const label = document.createElement('span');
        label.style.cssText = 'font-size:15px;color:var(--text-color,#333);';
        label.textContent = srcLabel.textContent.trim();

        item.appendChild(checkbox);
        item.appendChild(label);

        item.addEventListener('click', () => {
          srcCheckbox.checked = !srcCheckbox.checked;
          const nowChecked = srcCheckbox.checked;
          checkbox.style.border = `2px solid ${nowChecked ? 'var(--accent-color,#007aff)' : '#ccc'}`;
          checkbox.style.background = nowChecked ? 'var(--accent-color,#007aff)' : 'transparent';
          checkbox.innerHTML = nowChecked ? '<span style="color:#fff;font-size:14px;">✓</span>' : '';
          srcCheckbox.dispatchEvent(new Event('change', { bubbles: true }));
        });

        listWrap.appendChild(item);
      });

      // 如果没有选项
      if (sourceLabels.length === 0) {
        const empty = document.createElement('div');
        empty.style.cssText = 'padding:24px 16px;text-align:center;color:var(--text-secondary,#999);font-size:14px;';
        empty.textContent = '暂无可选项';
        listWrap.appendChild(empty);
      }

      // 确认按钮
      const footer = document.createElement('div');
      footer.style.cssText = 'padding:12px 16px;border-top:0.5px solid var(--border-color,#e0e0e0);';
      const confirmBtn = document.createElement('button');
      confirmBtn.textContent = '确定';
      confirmBtn.style.cssText = 'width:100%;padding:10px;background:var(--accent-color,#007aff);color:#fff;border:none;border-radius:10px;font-size:16px;font-weight:500;cursor:pointer;';
      confirmBtn.addEventListener('click', () => overlay.remove());
      footer.appendChild(confirmBtn);

      popup.appendChild(header);
      popup.appendChild(listWrap);
      popup.appendChild(footer);
      overlay.appendChild(popup);

      // 点击遮罩关闭
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) overlay.remove();
      });

      document.body.appendChild(overlay);
    }

    async function handleWorldBookImport(files) {
      if (!files || files.length === 0) return;

      try {
        // 分离JSON文件、TXT文件、ZIP文件和DOCX文件
        const jsonFiles = [];
        const txtFiles = [];
        const zipFiles = [];
        const docxFiles = [];

        for (const file of files) {
          if (file.name.toLowerCase().endsWith('.json')) {
            jsonFiles.push(file);
          } else if (file.name.toLowerCase().endsWith('.txt')) {
            txtFiles.push(file);
          } else if (file.name.toLowerCase().endsWith('.zip')) {
            zipFiles.push(file);
          } else if (file.name.toLowerCase().endsWith('.docx')) {
            docxFiles.push(file);
          }
        }

        // 处理JSON文件（保持原有逻辑，仅处理第一个JSON文件）
        if (jsonFiles.length > 0) {
          const file = jsonFiles[0];
          const text = await file.text();
          const data = JSON.parse(text);

          if (data.type === 'EPhoneWorldBookBackup') {
            console.log("检测到 EPhone 备份文件，执行标准导入...");
            await importWorldBooks(data);
          } else if (data.entries && typeof data.entries === 'object') {
            console.log("检测到 世界书文件，需要激活码...");
            try {
              await requirePinActivation();
              await importTavernWorldBook(data, file.name);
            } catch (error) {
              console.warn("世界书导入被取消:", error.message);
            }
          } else {
            throw new Error("文件格式无法识别。请确保您选择的是有效的 EPhone 世界书备份或 Tavern AI 世界书文件。");
          }
        }

        // 处理TXT文件
        if (txtFiles.length > 0) {
          await handleTxtWorldBookImport(txtFiles);
        }

        // 处理DOCX文件
        if (docxFiles.length > 0) {
          await handleDocxWorldBookImport(docxFiles);
        }

        // 处理ZIP文件
        if (zipFiles.length > 0) {
          await handleZipWorldBookImport(zipFiles);
        }

      } catch (error) {
        console.error("导入世界书时出错:", error);
        await showCustomAlert('导入失败', `文件解析或应用失败: ${error.message}`);
      }
    }

    // 新增：处理TXT文件导入
    async function handleTxtWorldBookImport(txtFiles) {
      try {
        // 读取所有TXT文件的内容
        const fileContents = await Promise.all(
          txtFiles.map(async (file) => ({
            name: file.name,
            content: await file.text()
          }))
        );

        // 显示确认对话框让用户选择要导入的文件
        const selectedFiles = await showTxtImportConfirmModal(fileContents);

        if (!selectedFiles || selectedFiles.length === 0) {
          return;
        }

        // 为每个选中的TXT文件创建一本世界书
        let importedCount = 0;
        for (const fileData of selectedFiles) {
          const bookName = fileData.name.replace(/\.txt$/i, '');
          const createdAt = Date.now();

          const newWorldBook = {
            id: 'wb_txt_' + createdAt + '_' + importedCount,
            createdAt,
            name: bookName,
            content: [{
              keys: [],
              comment: '由TXT文件导入',
              content: fileData.content.trim(),
              enabled: true
            }],
            categoryId: null
          };

          await db.worldBooks.add(newWorldBook);
          state.worldBooks.push(newWorldBook);
          importedCount++;

          // 添加小延迟确保ID唯一
          await new Promise(resolve => setTimeout(resolve, 10));
        }

        await renderWorldBookScreen();
        await showCustomAlert('导入成功', `成功导入 ${importedCount} 个TXT文件到世界书！`);

      } catch (error) {
        console.error("TXT文件导入失败:", error);
        await showCustomAlert('导入失败', `TXT文件导入失败: ${error.message}`);
      }
    }

    // 显示TXT文件导入确认对话框
    function showTxtImportConfirmModal(fileContents) {
      return new Promise((resolve) => {
        const modal = document.createElement('div');
        modal.className = 'modal';
        modal.style.display = 'flex';
        modal.innerHTML = `
          <div class="modal-content" style="max-width: 600px; max-height: 80vh; display: flex; flex-direction: column; border-radius: 16px; padding: 24px; background: var(--secondary-bg, #ffffff); box-shadow: 0 10px 30px rgba(0,0,0,0.1);">
            <h2 style="margin-top: 0; margin-bottom: 8px; font-size: 20px; color: var(--text-color, #333);">确认导入TXT文件</h2>
            <p style="color: var(--text-secondary, #666); margin-bottom: 20px; font-size: 14px;">
              找到 <span style="color: var(--accent-color, #007aff); font-weight: bold;">${fileContents.length}</span> 个TXT文件，请选择要导入的文件：
            </p>
            <div style="flex: 1; overflow-y: auto; margin-bottom: 24px; padding-right: 5px; border-radius: 8px;">
              ${fileContents.map((file, index) => `
                <div style="margin-bottom: 12px; padding: 16px; background: var(--hover-bg, #f8f9fa); border: 1px solid var(--border-color, #eaeaea); border-radius: 10px; transition: all 0.2s;">
                  <label style="display: flex; align-items: flex-start; cursor: pointer; margin: 0; width: 100%;">
                    <input type="checkbox" class="txt-import-checkbox" data-index="${index}" 
                           style="margin-right: 12px; margin-top: 4px; width: 18px; height: 18px; cursor: pointer; accent-color: var(--accent-color, #007aff);" checked>
                    <div style="flex: 1; min-width: 0;">
                      <div style="font-weight: 600; margin-bottom: 10px; color: var(--text-color, #333); font-size: 15px; word-break: break-all;">${escapeHTML(file.name)}</div>
                      <div style="font-size: 13px; color: var(--text-secondary, #666); max-height: 120px; overflow-y: auto; 
                                  white-space: pre-wrap; word-break: break-word; 
                                  background: var(--bg-color, #ffffff); padding: 12px; border-radius: 6px; border: 1px solid var(--border-color, #f0f0f0); line-height: 1.5;">
                        ${escapeHTML(file.content.substring(0, 200))}${file.content.length > 200 ? '...' : ''}
                      </div>
                      <div style="font-size: 12px; color: #999; margin-top: 8px; display: flex; align-items: center;">
                        <span style="display: inline-block; width: 4px; height: 4px; border-radius: 50%; background: #ccc; margin-right: 6px;"></span>
                        大小: ${(file.content.length / 1024).toFixed(2)} KB
                      </div>
                    </div>
                  </label>
                </div>
              `).join('')}
            </div>
            <div style="display: flex; gap: 12px; justify-content: flex-end; padding-top: 16px; border-top: 1px solid var(--border-color, #f0f0f0);">
              <button id="txt-import-select-all" style="padding: 10px 16px; background: var(--hover-bg, #f0f0f0); color: var(--text-color, #333); 
                      border: 1px solid var(--border-color, #dcdcdc); border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 500; transition: background 0.2s;">全选</button>
              <div style="flex: 1;"></div>
              <button id="txt-import-cancel" style="padding: 10px 20px; background: var(--hover-bg, #f0f0f0); color: var(--text-color, #333); 
                      border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 500; transition: background 0.2s;">取消</button>
              <button id="txt-import-confirm" style="padding: 10px 24px; background: var(--accent-color, #007aff); color: white; 
                      border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600; box-shadow: 0 4px 12px rgba(0,122,255,0.3); transition: transform 0.1s, box-shadow 0.2s;">确认导入</button>
            </div>
          </div>
        `;

        document.body.appendChild(modal);

        const checkboxes = modal.querySelectorAll('.txt-import-checkbox');

        // 全选/取消全选按钮
        const selectAllBtn = modal.querySelector('#txt-import-select-all');
        let allSelected = true;
        selectAllBtn.addEventListener('click', () => {
          allSelected = !allSelected;
          checkboxes.forEach(cb => cb.checked = allSelected);
          selectAllBtn.textContent = allSelected ? '取消全选' : '全选';
        });

        // 取消按钮
        modal.querySelector('#txt-import-cancel').addEventListener('click', () => {
          document.body.removeChild(modal);
          resolve(null);
        });

        // 确认按钮
        modal.querySelector('#txt-import-confirm').addEventListener('click', () => {
          const selected = [];
          checkboxes.forEach(cb => {
            if (cb.checked) {
              const index = parseInt(cb.dataset.index);
              selected.push(fileContents[index]);
            }
          });

          document.body.removeChild(modal);

          if (selected.length === 0) {
            showCustomAlert('提示', '请至少选择一个文件进行导入');
            resolve(null);
          } else {
            resolve(selected);
          }
        });

        // 点击模态框外部关闭
        modal.addEventListener('click', (e) => {
          if (e.target === modal) {
            document.body.removeChild(modal);
            resolve(null);
          }
        });
      });
    }

    // 新增：处理DOCX文件导入
    async function handleDocxWorldBookImport(docxFiles) {
      try {
        // 检查mammoth是否可用
        if (typeof mammoth === 'undefined') {
          throw new Error('mammoth库未加载，无法解析DOCX文件');
        }

        // 读取所有DOCX文件的内容
        const fileContents = await Promise.all(
          docxFiles.map(async (file) => {
            try {
              const arrayBuffer = await file.arrayBuffer();
              const result = await mammoth.extractRawText({ arrayBuffer: arrayBuffer });
              return {
                name: file.name,
                content: result.value
              };
            } catch (error) {
              console.error('解析DOCX文件失败:', file.name, error);
              return null;
            }
          })
        );

        // 过滤掉解析失败的文件
        const validFiles = fileContents.filter(f => f !== null && f.content);

        if (validFiles.length === 0) {
          await showCustomAlert('导入失败', '无法解析任何DOCX文件');
          return;
        }

        // 显示确认对话框让用户选择要导入的文件
        const selectedFiles = await showDocxImportConfirmModal(validFiles);

        if (!selectedFiles || selectedFiles.length === 0) {
          return;
        }

        // 为每个选中的DOCX文件创建一本世界书
        let importedCount = 0;
        for (const fileData of selectedFiles) {
          const bookName = fileData.name.replace(/\.docx$/i, '');
          const createdAt = Date.now();

          const newWorldBook = {
            id: 'wb_docx_' + createdAt + '_' + importedCount,
            createdAt,
            name: bookName,
            content: [{
              keys: [],
              comment: '由DOCX文件导入',
              content: fileData.content.trim(),
              enabled: true
            }],
            categoryId: null
          };

          await db.worldBooks.add(newWorldBook);
          state.worldBooks.push(newWorldBook);
          importedCount++;

          // 添加小延迟确保ID唯一
          await new Promise(resolve => setTimeout(resolve, 10));
        }

        await renderWorldBookScreen();
        await showCustomAlert('导入成功', `成功导入 ${importedCount} 个DOCX文件到世界书！`);

      } catch (error) {
        console.error('DOCX文件导入失败:', error);
        await showCustomAlert('导入失败', `DOCX文件导入失败: ${error.message}`);
      }
    }

    // 显示DOCX文件导入确认对话框
    function showDocxImportConfirmModal(fileContents) {
      return new Promise((resolve) => {
        const modal = document.createElement('div');
        modal.className = 'modal';
        modal.style.display = 'flex';
        modal.innerHTML = `
          <div class="modal-content" style="max-width: 600px; max-height: 80vh; display: flex; flex-direction: column; border-radius: 16px; padding: 24px; background: var(--secondary-bg, #ffffff); box-shadow: 0 10px 30px rgba(0,0,0,0.1);">
            <h2 style="margin-top: 0; margin-bottom: 8px; font-size: 20px; color: var(--text-color, #333);">确认导入DOCX文件</h2>
            <p style="color: var(--text-secondary, #666); margin-bottom: 20px; font-size: 14px;">
              找到 <span style="color: var(--accent-color, #007aff); font-weight: bold;">${fileContents.length}</span> 个DOCX文件，请选择要导入的文件：
            </p>
            <div style="flex: 1; overflow-y: auto; margin-bottom: 24px; padding-right: 5px; border-radius: 8px;">
              ${fileContents.map((file, index) => `
                <div style="margin-bottom: 12px; padding: 16px; background: var(--hover-bg, #f8f9fa); border: 1px solid var(--border-color, #eaeaea); border-radius: 10px; transition: all 0.2s;">
                  <label style="display: flex; align-items: flex-start; cursor: pointer; margin: 0; width: 100%;">
                    <input type="checkbox" class="docx-import-checkbox" data-index="${index}" 
                           style="margin-right: 12px; margin-top: 4px; width: 18px; height: 18px; cursor: pointer; accent-color: var(--accent-color, #007aff);" checked>
                    <div style="flex: 1; min-width: 0;">
                      <div style="font-weight: 600; margin-bottom: 10px; color: var(--text-color, #333); font-size: 15px; word-break: break-all;">${escapeHTML(file.name)}</div>
                      <div style="font-size: 13px; color: var(--text-secondary, #666); max-height: 120px; overflow-y: auto; 
                                  white-space: pre-wrap; word-break: break-word; 
                                  background: var(--bg-color, #ffffff); padding: 12px; border-radius: 6px; border: 1px solid var(--border-color, #f0f0f0); line-height: 1.5;">
                        ${escapeHTML(file.content.substring(0, 200))}${file.content.length > 200 ? '...' : ''}
                      </div>
                      <div style="font-size: 12px; color: #999; margin-top: 8px; display: flex; align-items: center;">
                        <span style="display: inline-block; width: 4px; height: 4px; border-radius: 50%; background: #ccc; margin-right: 6px;"></span>
                        大小: ${(file.content.length / 1024).toFixed(2)} KB
                      </div>
                    </div>
                  </label>
                </div>
              `).join('')}
            </div>
            <div style="display: flex; gap: 12px; justify-content: flex-end; padding-top: 16px; border-top: 1px solid var(--border-color, #f0f0f0);">
              <button id="docx-import-select-all" style="padding: 10px 16px; background: var(--hover-bg, #f0f0f0); color: var(--text-color, #333); 
                      border: 1px solid var(--border-color, #dcdcdc); border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 500; transition: background 0.2s;">全选</button>
              <div style="flex: 1;"></div>
              <button id="docx-import-cancel" style="padding: 10px 20px; background: var(--hover-bg, #f0f0f0); color: var(--text-color, #333); 
                      border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 500; transition: background 0.2s;">取消</button>
              <button id="docx-import-confirm" style="padding: 10px 24px; background: var(--accent-color, #007aff); color: white; 
                      border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600; box-shadow: 0 4px 12px rgba(0,122,255,0.3); transition: transform 0.1s, box-shadow 0.2s;">确认导入</button>
            </div>
          </div>
        `;

        document.body.appendChild(modal);

        const checkboxes = modal.querySelectorAll('.docx-import-checkbox');

        // 全选/取消全选按钮
        const selectAllBtn = modal.querySelector('#docx-import-select-all');
        let allSelected = true;
        selectAllBtn.addEventListener('click', () => {
          allSelected = !allSelected;
          checkboxes.forEach(cb => cb.checked = allSelected);
          selectAllBtn.textContent = allSelected ? '取消全选' : '全选';
        });

        // 取消按钮
        modal.querySelector('#docx-import-cancel').addEventListener('click', () => {
          document.body.removeChild(modal);
          resolve(null);
        });

        // 确认按钮
        modal.querySelector('#docx-import-confirm').addEventListener('click', () => {
          const selected = [];
          checkboxes.forEach(cb => {
            if (cb.checked) {
              const index = parseInt(cb.dataset.index);
              selected.push(fileContents[index]);
            }
          });

          document.body.removeChild(modal);

          if (selected.length === 0) {
            showCustomAlert('提示', '请至少选择一个文件进行导入');
            resolve(null);
          } else {
            resolve(selected);
          }
        });

        // 点击模态框外部关闭
        modal.addEventListener('click', (e) => {
          if (e.target === modal) {
            document.body.removeChild(modal);
            resolve(null);
          }
        });
      });
    }

    // 新增：处理ZIP文件导入
    async function handleZipWorldBookImport(zipFiles) {
      try {
        // 检查JSZip是否可用
        if (typeof JSZip === 'undefined') {
          throw new Error('JSZip库未加载，请刷新页面重试');
        }

        let allExtractedFiles = [];

        // 处理所有ZIP文件
        for (const zipFile of zipFiles) {
          console.log('正在处理ZIP文件:', zipFile.name);

          const zip = await JSZip.loadAsync(zipFile);
          const zipFileName = zipFile.name.replace(/\.zip$/i, '');

          // 遍历ZIP中的所有文件
          for (const [filename, file] of Object.entries(zip.files)) {
            // 跳过目录和JSON文件
            if (file.dir) continue;

            const lowerFilename = filename.toLowerCase();

            // 只处理TXT和DOCX文件，忽略JSON文件
            if (lowerFilename.endsWith('.json')) {
              console.log('跳过JSON文件:', filename);
              continue;
            }

            if (lowerFilename.endsWith('.txt')) {
              // 处理TXT文件
              const content = await file.async('text');
              allExtractedFiles.push({
                name: filename,
                content: content,
                type: 'txt',
                zipName: zipFileName
              });
              console.log('提取TXT文件:', filename);

            } else if (lowerFilename.endsWith('.docx')) {
              // 处理DOCX文件
              try {
                const arrayBuffer = await file.async('arraybuffer');

                // 使用mammoth解析DOCX
                if (typeof mammoth !== 'undefined') {
                  const result = await mammoth.extractRawText({ arrayBuffer: arrayBuffer });
                  allExtractedFiles.push({
                    name: filename,
                    content: result.value,
                    type: 'docx',
                    zipName: zipFileName
                  });
                  console.log('提取DOCX文件:', filename);
                } else {
                  console.warn('mammoth库未加载，无法解析DOCX文件:', filename);
                }
              } catch (error) {
                console.error('解析DOCX文件失败:', filename, error);
              }
            }
          }
        }

        if (allExtractedFiles.length === 0) {
          await showCustomAlert('提示', 'ZIP文件中没有找到可导入的TXT或DOCX文件（JSON文件已被忽略）');
          return;
        }

        console.log('从ZIP中提取的文件总数:', allExtractedFiles.length);

        // 显示确认对话框让用户选择要导入的文件
        const selectedFiles = await showZipImportConfirmModal(allExtractedFiles);

        if (!selectedFiles || selectedFiles.length === 0) {
          return;
        }

        // 为每个选中的文件创建一本世界书
        let importedCount = 0;
        for (const fileData of selectedFiles) {
          const bookName = fileData.name.replace(/\.(txt|docx)$/i, '');
          const createdAt = Date.now();

          const newWorldBook = {
            id: 'wb_zip_' + createdAt + '_' + importedCount,
            createdAt,
            name: `${bookName} (来自${fileData.zipName})`,
            content: [{
              keys: [],
              comment: `由ZIP文件中的${fileData.type.toUpperCase()}文件导入`,
              content: fileData.content.trim(),
              enabled: true
            }],
            categoryId: null
          };

          await db.worldBooks.add(newWorldBook);
          state.worldBooks.push(newWorldBook);
          importedCount++;

          // 添加小延迟确保ID唯一
          await new Promise(resolve => setTimeout(resolve, 10));
        }

        await renderWorldBookScreen();
        await showCustomAlert('导入成功', `成功从ZIP文件导入 ${importedCount} 个世界书！`);

      } catch (error) {
        console.error('ZIP文件导入失败:', error);
        await showCustomAlert('导入失败', `ZIP文件导入失败: ${error.message}`);
      }
    }

    // 显示ZIP文件导入确认对话框
    function showZipImportConfirmModal(fileContents) {
      return new Promise((resolve) => {
        const modal = document.createElement('div');
        modal.className = 'modal';
        modal.style.display = 'flex';
        modal.innerHTML = `
          <div class="modal-content" style="max-width: 600px; max-height: 80vh; display: flex; flex-direction: column; border-radius: 16px; padding: 24px; background: var(--secondary-bg, #ffffff); box-shadow: 0 10px 30px rgba(0,0,0,0.1);">
            <h2 style="margin-top: 0; margin-bottom: 8px; font-size: 20px; color: var(--text-color, #333);">确认从ZIP导入文件</h2>
            <p style="color: var(--text-secondary, #666); margin-bottom: 20px; font-size: 14px;">
              从ZIP文件中找到 <span style="color: var(--accent-color, #007aff); font-weight: bold;">${fileContents.length}</span> 个可导入文件（TXT/DOCX），请选择要导入的文件：
            </p>
            <div style="flex: 1; overflow-y: auto; margin-bottom: 24px; padding-right: 5px; border-radius: 8px;">
              ${fileContents.map((file, index) => `
                <div style="margin-bottom: 12px; padding: 16px; background: var(--hover-bg, #f8f9fa); border: 1px solid var(--border-color, #eaeaea); border-radius: 10px; transition: all 0.2s;">
                  <label style="display: flex; align-items: flex-start; cursor: pointer; margin: 0; width: 100%;">
                    <input type="checkbox" class="zip-import-checkbox" data-index="${index}" 
                           style="margin-right: 12px; margin-top: 4px; width: 18px; height: 18px; cursor: pointer; accent-color: var(--accent-color, #007aff);" checked>
                    <div style="flex: 1; min-width: 0;">
                      <div style="font-weight: 600; margin-bottom: 6px; color: var(--text-color, #333); font-size: 15px; word-break: break-all; display: flex; align-items: center; flex-wrap: wrap; gap: 8px;">
                        ${escapeHTML(file.name)}
                        <span style="background: var(--accent-color, #007aff); color: white; padding: 2px 8px; border-radius: 4px; 
                                     font-size: 11px; font-weight: normal;">${file.type.toUpperCase()}</span>
                      </div>
                      <div style="font-size: 12px; color: var(--text-secondary, #888); margin-bottom: 10px; display: flex; align-items: center;">
                        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" style="margin-right: 4px;"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="7 10 12 15 17 10"></polyline><line x1="12" y1="15" x2="12" y2="3"></line></svg>
                        来自: ${escapeHTML(file.zipName)}.zip
                      </div>
                      <div style="font-size: 13px; color: var(--text-secondary, #666); max-height: 120px; overflow-y: auto; 
                                  white-space: pre-wrap; word-break: break-word; 
                                  background: var(--bg-color, #ffffff); padding: 12px; border-radius: 6px; border: 1px solid var(--border-color, #f0f0f0); line-height: 1.5;">
                        ${escapeHTML(file.content.substring(0, 200))}${file.content.length > 200 ? '...' : ''}
                      </div>
                      <div style="font-size: 12px; color: #999; margin-top: 8px; display: flex; align-items: center;">
                        <span style="display: inline-block; width: 4px; height: 4px; border-radius: 50%; background: #ccc; margin-right: 6px;"></span>
                        大小: ${(file.content.length / 1024).toFixed(2)} KB
                      </div>
                    </div>
                  </label>
                </div>
              `).join('')}
            </div>
            <div style="display: flex; gap: 12px; justify-content: flex-end; padding-top: 16px; border-top: 1px solid var(--border-color, #f0f0f0);">
              <button id="zip-import-select-all" style="padding: 10px 16px; background: var(--hover-bg, #f0f0f0); color: var(--text-color, #333); 
                      border: 1px solid var(--border-color, #dcdcdc); border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 500; transition: background 0.2s;">全选</button>
              <div style="flex: 1;"></div>
              <button id="zip-import-cancel" style="padding: 10px 20px; background: var(--hover-bg, #f0f0f0); color: var(--text-color, #333); 
                      border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 500; transition: background 0.2s;">取消</button>
              <button id="zip-import-confirm" style="padding: 10px 24px; background: var(--accent-color, #007aff); color: white; 
                      border: none; border-radius: 8px; cursor: pointer; font-size: 14px; font-weight: 600; box-shadow: 0 4px 12px rgba(0,122,255,0.3); transition: transform 0.1s, box-shadow 0.2s;">确认导入</button>
            </div>
          </div>
        `;

        document.body.appendChild(modal);

        const checkboxes = modal.querySelectorAll('.zip-import-checkbox');

        // 全选/取消全选按钮
        const selectAllBtn = modal.querySelector('#zip-import-select-all');
        let allSelected = true;
        selectAllBtn.addEventListener('click', () => {
          allSelected = !allSelected;
          checkboxes.forEach(cb => cb.checked = allSelected);
          selectAllBtn.textContent = allSelected ? '取消全选' : '全选';
        });

        // 取消按钮
        modal.querySelector('#zip-import-cancel').addEventListener('click', () => {
          document.body.removeChild(modal);
          resolve(null);
        });

        // 确认按钮
        modal.querySelector('#zip-import-confirm').addEventListener('click', () => {
          const selected = [];
          checkboxes.forEach(cb => {
            if (cb.checked) {
              const index = parseInt(cb.dataset.index);
              selected.push(fileContents[index]);
            }
          });

          document.body.removeChild(modal);

          if (selected.length === 0) {
            showCustomAlert('提示', '请至少选择一个文件进行导入');
            resolve(null);
          } else {
            resolve(selected);
          }
        });

        // 点击模态框外部关闭
        modal.addEventListener('click', (e) => {
          if (e.target === modal) {
            document.body.removeChild(modal);
            resolve(null);
          }
        });
      });
    }


    async function importTavernWorldBook(tavernData, fileName) {
      const bookNameSuggestion = fileName.replace(/\.json$/i, '');

      const newBookName = await showCustomPrompt(
        "导入 Tavern AI 世界书",
        "请为这本设定集命名：",
        bookNameSuggestion
      );

      if (!newBookName || !newBookName.trim()) {
        alert("导入已取消，因为未提供书名。");
        return;
      }

      const newEntries = Object.values(tavernData.entries).map(entry => {

        return {
          keys: entry.key || [],
          comment: entry.comment || '无备注',
          content: entry.content || '',
          enabled: !entry.disable
        };
      }).filter(entry => entry.content);

      if (newEntries.length === 0) {
        alert("这个 Tavern AI 世界书中没有找到任何有效的条目。");
        return;
      }

      const createdAt = Date.now();
      const newWorldBook = {
        id: 'wb_' + createdAt,
        createdAt,
        name: newBookName.trim(),
        content: newEntries,
        categoryId: null
      };

      await db.worldBooks.add(newWorldBook);
      state.worldBooks.push(newWorldBook);
      await renderWorldBookScreen();

      await showCustomAlert('导入成功！', `已成功从 Tavern AI 文件导入设定集《${newBookName}》。`);
    }


    function showWorldBookExportSelectionModal(books, categories) {
      return new Promise(resolve => {
        const modal = document.getElementById('custom-modal-overlay');
        const modalTitle = document.getElementById('custom-modal-title');
        const modalBody = document.getElementById('custom-modal-body');
        const modalFooter = document.querySelector('#custom-modal .custom-modal-footer');

        if (!modal || !modalTitle || !modalBody || !modalFooter) {
          resolve(books);
          return;
        }

        modalTitle.textContent = '选择要导出的世界书';
        modalBody.innerHTML = `
          <div style="display:flex; align-items:center; justify-content:space-between; gap:8px; margin-bottom:10px;">
            <span id="world-book-export-count" style="font-size:13px; color:var(--text-secondary, #666);"></span>
            <div style="display:flex; gap:6px;">
              <button type="button" id="select-all-world-books-for-export" style="padding:5px 9px; border:1px solid var(--border-color, #ddd); border-radius:7px; background:var(--secondary-bg, #fff); color:var(--text-color, #333); cursor:pointer;">全选</button>
              <button type="button" id="deselect-all-world-books-for-export" style="padding:5px 9px; border:1px solid var(--border-color, #ddd); border-radius:7px; background:var(--secondary-bg, #fff); color:var(--text-color, #333); cursor:pointer;">取消全选</button>
            </div>
          </div>
          <div id="world-book-export-list" style="max-height:48vh; overflow-y:auto; border:1px solid var(--border-color, #e5e5e5); border-radius:9px; text-align:left;"></div>
        `;

        const categoryNameById = new Map(categories.map(category => [String(category.id), category.name]));
        const list = document.getElementById('world-book-export-list');
        const count = document.getElementById('world-book-export-count');
        const checkboxes = [];

        books.forEach((book, index) => {
          const row = document.createElement('label');
          row.style.cssText = 'display:flex; align-items:center; gap:10px; padding:10px 11px; cursor:pointer; border-bottom:1px solid var(--border-color, #eee);';

          const checkbox = document.createElement('input');
          checkbox.type = 'checkbox';
          checkbox.checked = true;
          checkbox.dataset.bookIndex = String(index);
          checkbox.style.cssText = 'width:18px; height:18px; padding:0; margin:0; flex:0 0 auto; cursor:pointer;';
          checkboxes.push(checkbox);

          const text = document.createElement('span');
          text.style.cssText = 'display:flex; flex-direction:column; min-width:0; flex:1;';

          const name = document.createElement('span');
          name.textContent = book.name || '未命名世界书';
          name.style.cssText = 'font-size:14px; color:var(--text-color, #333); overflow:hidden; text-overflow:ellipsis; white-space:nowrap;';
          text.appendChild(name);

          if (book.categoryId !== null && book.categoryId !== undefined && book.categoryId !== '') {
            const category = document.createElement('span');
            category.textContent = categoryNameById.get(String(book.categoryId)) || '未知分类';
            category.style.cssText = 'margin-top:2px; font-size:11px; color:var(--text-secondary, #888);';
            text.appendChild(category);
          }

          row.appendChild(checkbox);
          row.appendChild(text);
          list.appendChild(row);
        });

        const lastRow = list.lastElementChild;
        if (lastRow) lastRow.style.borderBottom = 'none';

        modalFooter.style.cssText = '';
        modalFooter.style.flexDirection = 'row';
        modalFooter.innerHTML = `
          <button type="button" id="custom-modal-cancel">取消</button>
          <button type="button" id="custom-modal-confirm" class="confirm-btn">导出</button>
        `;

        const cancelBtn = document.getElementById('custom-modal-cancel');
        const confirmBtn = document.getElementById('custom-modal-confirm');
        const selectAllBtn = document.getElementById('select-all-world-books-for-export');
        const deselectAllBtn = document.getElementById('deselect-all-world-books-for-export');

        const updateCount = () => {
          const selectedCount = checkboxes.filter(checkbox => checkbox.checked).length;
          count.textContent = `已选择 ${selectedCount} / ${books.length} 本`;
          confirmBtn.disabled = selectedCount === 0;
          confirmBtn.style.opacity = selectedCount === 0 ? '0.45' : '1';
          confirmBtn.style.cursor = selectedCount === 0 ? 'not-allowed' : 'pointer';
        };

        checkboxes.forEach(checkbox => checkbox.addEventListener('change', updateCount));
        selectAllBtn.onclick = () => {
          checkboxes.forEach(checkbox => { checkbox.checked = true; });
          updateCount();
        };
        deselectAllBtn.onclick = () => {
          checkboxes.forEach(checkbox => { checkbox.checked = false; });
          updateCount();
        };
        cancelBtn.onclick = () => {
          modal.classList.remove('visible');
          resolve(null);
        };
        confirmBtn.onclick = () => {
          const selectedBooks = checkboxes
            .filter(checkbox => checkbox.checked)
            .map(checkbox => books[Number(checkbox.dataset.bookIndex)]);
          modal.classList.remove('visible');
          resolve(selectedBooks);
        };

        updateCount();
        modal.classList.add('visible');
      });
    }

    async function exportWorldBooks() {
      try {
        const books = await db.worldBooks.toArray();
        const categories = await db.worldBookCategories.toArray();

        if (books.length === 0) {
          alert("没有可导出的世界书数据。");
          return;
        }

        const selectedBooks = await showWorldBookExportSelectionModal(books, categories);
        if (!selectedBooks) return;

        const selectedCategoryIds = new Set(
          selectedBooks
            .map(book => book.categoryId)
            .filter(categoryId => categoryId !== null && categoryId !== undefined && categoryId !== '')
            .map(String)
        );
        const selectedCategories = categories.filter(category => selectedCategoryIds.has(String(category.id)));

        const backupData = {
          type: 'EPhoneWorldBookBackup',
          version: 1,
          timestamp: Date.now(),
          books: selectedBooks,
          categories: selectedCategories
        };

        const blob = new Blob(
          [JSON.stringify(backupData, null, 2)], {
          type: 'application/json'
        }
        );
        const url = URL.createObjectURL(blob);
        const link = document.createElement('a');
        link.href = url;
        link.download = `EPhone-WorldBooks-${new Date().toISOString().split('T')[0]}.json`;
        link.click();
        URL.revokeObjectURL(url);

        await showCustomAlert('导出成功', `已成功导出 ${selectedBooks.length} 本世界书！`);

      } catch (error) {
        console.error("导出世界书时出错:", error);
        await showCustomAlert('导出失败', `发生了一个错误: ${error.message}`);
      }
    }


    async function importWorldBooks(data) {

      try {
        if (data.type !== 'EPhoneWorldBookBackup' || !data.books) {
          throw new Error("文件格式不正确，这不是一个有效的世界书备份文件。");
        }

        const confirmed = await showCustomConfirm(
          '导入世界书',
          '这将用文件中的数据【完全覆盖】您当前所有的世界书和分类。此操作不可撤销！', {
          confirmButtonClass: 'btn-danger',
          confirmText: '确认覆盖'
        }
        );

        if (!confirmed) return;

        await db.transaction('rw', db.worldBooks, db.worldBookCategories, async () => {
          await db.worldBooks.clear();
          await db.worldBookCategories.clear();

          if (Array.isArray(data.books)) {
            await db.worldBooks.bulkPut(data.books);
          }
          if (Array.isArray(data.categories)) {
            await db.worldBookCategories.bulkPut(data.categories);
          }
        });


        state.worldBooks = await db.worldBooks.toArray();
        await renderWorldBookScreen();

        await showCustomAlert('导入成功', '世界书数据已成功恢复！');

      } catch (error) {
        console.error("导入世界书时出错:", error);
        await showCustomAlert('导入失败', `文件解析或应用失败: ${error.message}`);
      }
    }



    const lastActiveTimestamp = localStorage.getItem('ephoneLastActiveTimestamp');
    if (lastActiveTimestamp) {
      const minutesOffline = (Date.now() - parseInt(lastActiveTimestamp)) / (1000 * 60);

      if (minutesOffline > 5) {


        simulateBackgroundActivity(minutesOffline);
      }
    }

    setupCharPlayerControls();

    window.showScreen = showScreen;
    window.openRenderingRulesScreen = openRenderingRulesScreen;
    window.handleListenTogetherClick = handleListenTogetherClick;

    window.openCharacterSelector = openCharacterSelector;
    window.openCharApp = openCharApp;
    window.switchToMyPhone = switchToMyPhone;
    window.openCharWallet = openCharWallet;
    window.switchToCharHomeScreen = switchToCharHomeScreen;

    // MY Phone 函数暴露
    window.openMyphoneScreen = openMyphoneScreen;
    window.openMyPhoneApp = openMyPhoneApp;
    window.switchToMyPhoneHomeScreen = switchToMyPhoneHomeScreen;
    window.switchToCPhone = switchToCPhone;
    window.openMyPhoneSettings = openMyPhoneSettings;
    window.openMyPhoneViewRecords = openMyPhoneViewRecords;
    window.showMyPhoneAddContactDialog = showMyPhoneAddContactDialog;
    window.manualCreateMyPhoneContact = manualCreateMyPhoneContact;
    window.showImportMainScreenCharacters = showImportMainScreenCharacters;
    window.updateImportSelectAllState = updateImportSelectAllState;
    window.importSelectedCharacters = importSelectedCharacters;
    window.openMyPhoneContactSettings = openMyPhoneContactSettings;
    window.saveMyPhoneContactSettings = saveMyPhoneContactSettings;
    window.changeMyPhoneContactAvatar = changeMyPhoneContactAvatar;
    window.addMyPhoneMessage = addMyPhoneMessage;
    window.showMyPhoneTransferActionModal = showMyPhoneTransferActionModal;
    window.handleMyPhoneTransferResponse = handleMyPhoneTransferResponse;



    const stickerActionBar = document.createElement('div');
    stickerActionBar.id = 'sticker-action-bar';
    stickerActionBar.innerHTML = `
       <input type="checkbox" id="select-all-stickers-checkbox" style="margin-right: 10px;">
      <button id="delete-selected-stickers-btn" class="form-button-secondary">删除 (0)</button>
   `;
    document.getElementById('sticker-panel').appendChild(stickerActionBar);
    const exportStickersBtn = document.createElement('button');
    exportStickersBtn.id = 'export-selected-stickers-btn';
    exportStickersBtn.textContent = '导出 (0)';
    exportStickersBtn.className = 'form-button'; // 使用主按钮样式
    exportStickersBtn.style.marginLeft = '10px';

    stickerActionBar.appendChild(exportStickersBtn);

    exportStickersBtn.addEventListener('click', executeBatchExportStickers);
    const globalCssStyleTag = document.createElement('style');
    globalCssStyleTag.id = 'global-custom-style';
    document.head.appendChild(globalCssStyleTag);


    // 初始化 qzoneStickerPanelState 并暴露到 window，供 qzone.js 等模块访问
    if (!window.qzoneStickerPanelState) {
      window.qzoneStickerPanelState = {
        isOpen: false,
        activePostId: null,
        panelEl: null,
        gridEl: null
      };
    }
    const qzoneStickerPanelState = window.qzoneStickerPanelState;
    qzoneStickerPanelState.panelEl = document.getElementById('qzone-sticker-panel');
    qzoneStickerPanelState.gridEl = document.getElementById('qzone-sticker-grid');

    window.EPhoneNight.init();



    const customBubbleStyleTag = document.createElement('style');
    customBubbleStyleTag.id = 'custom-bubble-style';
    document.head.appendChild(customBubbleStyleTag);



    const previewBubbleStyleTag = document.createElement('style');
    previewBubbleStyleTag.id = 'preview-bubble-style';
    document.head.appendChild(previewBubbleStyleTag);




    applyScopedCss('', '#chat-messages', 'custom-bubble-style');
    applyScopedCss('', '#settings-preview-area', 'preview-bubble-style');

    window.openRenderingRulesScreen = openRenderingRulesScreen;
    window.showScreen = showScreen;
    window.renderChatListProxy = renderChatList;
    window.renderApiSettingsProxy = renderApiSettings;
    window.renderWallpaperScreenProxy = renderWallpaperScreen;
    window.renderWorldBookScreenProxy = renderWorldBookScreen;

    await loadAllDataFromDB();
    // 在常规数据加载完成后再恢复异常中断的通话，避免启动阶段读取到半初始化状态。
    if (typeof window.recoverInterruptedVoiceCalls === 'function') {
      await window.recoverInterruptedVoiceCalls();
    }
    await initFunds();

    // 初始化提示词管理器
    if (typeof initPromptManagerUI === 'function') {
      initPromptManagerUI();
    }

    applyStatusBarVisibility();
    applyPhoneFrame(state.globalSettings.showPhoneFrame);
    applyDetachStatusBarMode(state.globalSettings.detachStatusBar);
    applyMinimalChatUI(state.globalSettings.enableMinimalChatUI);
    if (typeof applyApiStyleBeautify === 'function') applyApiStyleBeautify();
    await migrateOldRedPacketData();


    applyGlobalCss(state.globalSettings.globalCss);



    const storedCount = parseInt(localStorage.getItem('unreadPostsCount')) || 0;
    updateUnreadIndicator(storedCount);



    // 完整恢复字体设置，包含本地字体、默认字号和区域范围。
    if (state.globalSettings) void applyCustomFont(state.globalSettings.fontUrl || '');

    updateClock();
    if (window._clockTimer) clearInterval(window._clockTimer);
    window._clockTimer = setInterval(updateClock, 1000 * 30);
    applyGlobalWallpaper();
    initBatteryManager();

    applyAppIcons();
    applyWidgetData();





    document.getElementById('rules-tabs').addEventListener('click', (e) => {
      if (e.target.classList.contains('rules-tab')) {
        switchRuleCategory(e.target.dataset.categoryId);
      }
    });



    document.getElementById('add-new-rule-btn').addEventListener('click', () => openRuleEditor(null));
    document.getElementById('cancel-rule-editor-btn').addEventListener('click', () => {
      document.getElementById('rule-editor-modal').classList.remove('visible');
    });
    document.getElementById('save-rule-btn').addEventListener('click', saveRenderingRule);



    document.getElementById('pat-btn').addEventListener('click', async () => {

      if (state.activeChatId && !state.chats[state.activeChatId].isGroup) {
        const chat = state.chats[state.activeChatId];

        // 弹出选择框：拍自己还是拍对方
        const choice = await showChoiceModal('拍一拍', [
          { text: '拍对方', value: 'pat_other' },
          { text: '拍自己', value: 'pat_self' }
        ]);

        if (choice === 'pat_other') {
          handleUserPat(chat.id, chat.originalName);
        } else if (choice === 'pat_self') {
          handleUserPatSelf(chat.id);
        }
      }
    });


    let activeAnnouncementId = null;


    function showAnnouncementActions(annoId) {
      activeAnnouncementId = annoId;
      const chat = state.chats[state.activeChatId];
      const announcement = chat.announcements.find(a => a.id === annoId);
      if (!announcement) return;

      const pinButton = document.getElementById('announcement-action-pin');

      pinButton.textContent = announcement.isPinned ? '取消置顶' : '置顶公告';

      document.getElementById('announcement-actions-modal').classList.add('visible');
    }


    async function handlePinAnnouncement() {
      if (!activeAnnouncementId) return;
      const chat = state.chats[state.activeChatId];
      const announcement = chat.announcements.find(a => a.id === activeAnnouncementId);
      if (announcement) {
        announcement.isPinned = !announcement.isPinned;
        await db.chats.put(chat);
        showAnnouncementBoard();
      }
      document.getElementById('announcement-actions-modal').classList.remove('visible');
    }


    async function handleDeleteAnnouncement() {
      if (!activeAnnouncementId) return;

      const confirmed = await showCustomConfirm("确认删除", "确定要删除这条公告吗？此操作不可恢复。", {
        confirmButtonClass: 'btn-danger'
      });

      if (confirmed) {
        const chat = state.chats[state.activeChatId];

        chat.announcements = chat.announcements.filter(a => a.id !== activeAnnouncementId);
        await db.chats.put(chat);
        showAnnouncementBoard();
      }
      document.getElementById('announcement-actions-modal').classList.remove('visible');
    }

    document.getElementById('custom-modal-cancel').addEventListener('click', hideCustomModal);
    document.getElementById('custom-modal-overlay').addEventListener('click', (e) => {
      if (e.target === document.getElementById('custom-modal-overlay')) hideCustomModal();
    });
    // 查看数据分布按钮
    document.getElementById('view-data-distribution-btn').addEventListener('click', viewDataDistribution);
    
    // 数据分析统计界面按钮
    document.getElementById('data-distribution-back-btn').addEventListener('click', () => {
      showScreen('api-settings-screen');
    });
    
    document.getElementById('refresh-distribution-btn').addEventListener('click', async () => {
      const container = document.getElementById('data-distribution-container');
      await renderDistributionData(container);
      showToast('数据已刷新', 'success');
    });

    document.getElementById('export-data-btn').addEventListener('click', async () => {

      const choice = await showChoiceModal('选择导出方式', [{
        text: '分片导出（推荐，下载压缩包，解压后逐个导入里面的文件）',
        value: 'slice'
      },
      {
        text: '智能导出 (单个大文件，太大可能会导致导入不了)',
        value: 'stream'
      },
      {
        text: '传统导出 (兼容旧版或内存小的浏览器)',
        value: 'blob'
      }
      ]);


      if (choice === 'slice') {
        await exportDataAsSlicedZip();
      } else if (choice === 'stream') {
        await exportDataAsStream();
      } else if (choice === 'blob') {
        await exportDataAsBlob();
      }

    });

    // 高级导出导入功能
    document.getElementById('advanced-export-btn').addEventListener('click', async () => {
      await showAdvancedExportImportModal();
    });

    document.getElementById('advanced-import-btn')?.addEventListener('click', () => {
      document.getElementById('advanced-import-input').click();
    });

    // 高级导入文件选择
    document.getElementById('advanced-import-input').addEventListener('change', async (e) => {
      const file = e.target.files[0];
      if (file) {
        await handleAdvancedImport(file);
        e.target.value = ''; // 清空文件选择
      }
    });

    document.getElementById('cleanup-data-btn').addEventListener('click', cleanupRedundantData);

    document.getElementById('offline-mode-toggle').addEventListener('change', (e) => {

      document.getElementById('offline-mode-options').style.display = e.target.checked ? 'block' : 'none';
    });
    
    const replyCountToggle = document.getElementById('enable-reply-count-range-toggle');
    const replyCountConfig = document.getElementById('reply-count-range-config');
    const replyCountRangeFields = document.getElementById('reply-count-range-fields');
    const replyCountThresholdField = document.getElementById('reply-count-threshold-field');
    const replyCountThresholdLabel = document.getElementById('reply-count-threshold-label');
    const minReplyCountInput = document.getElementById('min-reply-count-input');
    const maxReplyCountInput = document.getElementById('max-reply-count-input');
    const replyCountThresholdInput = document.getElementById('reply-count-threshold-input');
    const replyCountHint = document.getElementById('reply-count-hint');

    function readReplyCountDraft() {
      const mode = replyCountConfig.querySelector('input[name="reply-count-mode"]:checked').value;
      if (mode === 'range') {
        const min = minReplyCountInput.valueAsNumber;
        const max = maxReplyCountInput.valueAsNumber;
        if (!Number.isSafeInteger(min) || min < 1) {
          return { message: '最少回复条数须为正整数', invalidInput: minReplyCountInput };
        }
        if (!Number.isSafeInteger(max) || max < min) {
          return { message: '最多回复条数须为整数，且不能少于最少条数', invalidInput: maxReplyCountInput };
        }
        const message = min === max ? `每次回复 ${min} 条` : `每次回复 ${min} 至 ${max} 条`;
        return { settings: { replyCountMode: mode, minReplyCount: min, maxReplyCount: max }, message };
      }

      const threshold = replyCountThresholdInput.valueAsNumber;
      const less = mode === 'less';
      const bound = less ? threshold - 1 : threshold + 1;
      if (!Number.isSafeInteger(threshold) || !Number.isSafeInteger(bound) || threshold < (less ? 2 : 0)) {
        const message = less ? '请输入至少为 2 的有效整数' : '请输入 0 或更大的有效整数';
        return { message, invalidInput: replyCountThresholdInput };
      }
      const message = less ? `最多回复 ${bound} 条` : `至少回复 ${bound} 条`;
      return { settings: { replyCountMode: mode, replyCountThreshold: threshold }, message };
    }

    function updateReplyCountFields() {
      const mode = replyCountConfig.querySelector('input[name="reply-count-mode"]:checked').value;
      replyCountConfig.hidden = !replyCountToggle.checked;
      replyCountRangeFields.hidden = mode !== 'range';
      replyCountThresholdField.hidden = mode === 'range';
      replyCountThresholdLabel.textContent = mode === 'more' ? '大于' : '小于';
      replyCountThresholdInput.min = mode === 'more' ? 0 : 2;
      replyCountHint.textContent = readReplyCountDraft().message;
    }

    replyCountToggle.addEventListener('change', updateReplyCountFields);
    replyCountConfig.addEventListener('input', updateReplyCountFields);
    
    document.getElementById('import-btn').addEventListener('click', () => document.getElementById('import-data-input').click());
    document.getElementById('time-perception-toggle').addEventListener('change', (e) => {
      document.getElementById('time-zone-group').style.display = e.target.checked ? 'block' : 'none';
    });
    
    // 双语模式开关事件
    document.getElementById('bilingual-mode-toggle').addEventListener('change', (e) => {
      document.getElementById('bilingual-display-mode-group').style.display = e.target.checked ? 'flex' : 'none';
      document.getElementById('language-policy-settings').style.display = e.target.checked ? 'block' : 'none';
      if (state.activeChatId && state.chats[state.activeChatId] && state.chats[state.activeChatId].isGroup) {
        document.getElementById('bilingual-characters-group').style.display = e.target.checked ? 'block' : 'none';
      }
    });
    if (window.languagePolicy) window.languagePolicy.bindSettingsUi();
    
    // 自动记忆开关实时生效
    document.getElementById('auto-memory-toggle').addEventListener('change', (e) => {
      const chat = state.chats[state.activeChatId];
      if (chat) {
        chat.settings.enableAutoMemory = e.target.checked;
        db.chats.put(chat); // 立即保存到数据库
      }
    });
    
    // 记忆模式选择器事件绑定
    document.querySelectorAll('#memory-mode-selector .memory-mode-option').forEach(option => {
      option.addEventListener('click', async () => {
        const chat = state.chats[state.activeChatId];
        if (!chat) return;
        const mode = option.dataset.mode;
        
        // 更新UI
        document.querySelectorAll('#memory-mode-selector .memory-mode-option').forEach(o => o.classList.remove('active'));
        option.classList.add('active');
        
        // 更新设置
        chat.settings.memoryMode = mode;
        // 同步兼容性开关
        chat.settings.enableStructuredMemory = (mode === 'structured');
        chat.settings.enableDiaryMode = (mode === 'diary');
        document.getElementById('structured-memory-toggle').checked = (mode === 'structured');
        document.getElementById('diary-mode-toggle').checked = (mode === 'diary');
        
        // 显示/隐藏日记模式子选项
        const diaryOptions = document.getElementById('diary-mode-options');
        if (diaryOptions) diaryOptions.style.display = (mode === 'diary') ? 'flex' : 'none';
        
        await db.chats.put(chat);
        
        if (window.GroupMemory?.independent(chat)) return;
        // 如果切换到结构化模式且有长期记忆，提示转换
        if (mode === 'structured' && chat.longTermMemory && chat.longTermMemory.length > 0 && window.structuredMemoryManager) {
          const confirmed = await showCustomConfirm(
            '转换长期记忆',
            `检测到你有 ${chat.longTermMemory.length} 条长期记忆。是否将它们自动转换为结构化记忆？`,
            { confirmButtonText: '立即转换', cancelButtonText: '暂不转换' }
          );
          if (confirmed) {
            showToast('正在转换长期记忆...', 'info');
            await convertLongTermMemoryToStructured(state.activeChatId);
          }
        } else if (mode === 'vector' && window.vectorMemoryManager) {
          // 检查是否有长期记忆或结构化记忆数据
          const hasLongTerm = chat.longTermMemory && chat.longTermMemory.length > 0;
          let hasStructured = false;
          if (chat.structuredMemory) {
             const stats = window.structuredMemoryManager.getStats(chat);
             hasStructured = stats.factsCount > 0 || stats.eventsTotal > 0 || stats.decisionsCount > 0 || stats.plansCount > 0 || stats.emotionsCount > 0 || Object.values(stats.customStats).some(c => c > 0);
          }
          
          if (hasLongTerm || hasStructured) {
             await convertLongTermMemoryToVector(state.activeChatId);
          }
        }
      });
    });

    // 日记模式开关实时生效
    document.getElementById('diary-mode-toggle').addEventListener('change', (e) => {
      const chat = state.chats[state.activeChatId];
      if (chat) {
        chat.settings.enableDiaryMode = e.target.checked;
        db.chats.put(chat); // 立即保存到数据库
      }
    });
    
    // 结构化记忆开关实时生效（兼容旧逻辑，现在由模式选择器控制）
    document.getElementById('structured-memory-toggle').addEventListener('change', async (e) => {
      const chat = state.chats[state.activeChatId];
      if (chat) {
        const wasEnabled = chat.settings.enableStructuredMemory;
        const isNowEnabled = e.target.checked;
        chat.settings.enableStructuredMemory = isNowEnabled;
        await db.chats.put(chat); // 立即保存到数据库
        
        // 如果从关闭变为开启，且有长期记忆，则自动转换
        if (!wasEnabled && isNowEnabled && chat.longTermMemory && chat.longTermMemory.length > 0) {
          const confirmed = await showCustomConfirm(
            '转换长期记忆', 
            `检测到你有 ${chat.longTermMemory.length} 条长期记忆。是否将它们自动转换为结构化记忆？\n\n这将调用API进行转换，会消耗一定额度。`,
            { confirmButtonText: '立即转换', cancelButtonText: '暂不转换' }
          );
          
          if (confirmed) {
            showToast('正在转换长期记忆...', 'info');
            await convertLongTermMemoryToStructured(state.activeChatId);
          }
        }
      }
    });
    
    // 限制长期记忆开关实时生效
    document.getElementById('limit-memory-toggle').addEventListener('change', async (e) => {
      const chat = state.chats[state.activeChatId];
      if (chat) {
        chat.settings.limitLongTermMemory = e.target.checked;
        await db.chats.put(chat);
        
        // 显示/隐藏输入框
        document.getElementById('memory-limit-input-group').style.display = 
          e.target.checked ? 'block' : 'none';
        updateTokenCountDisplay();
      }
    });
    
    // 限制数量输入框实时保存
    document.getElementById('memory-limit-count').addEventListener('change', async (e) => {
      const chat = state.chats[state.activeChatId];
      if (chat) {
        const value = parseInt(e.target.value) || 50;
        // 确保值在合理范围内
        const clampedValue = Math.max(1, Math.min(1000, value));
        e.target.value = clampedValue;
        chat.settings.longTermMemoryLimit = clampedValue;
        await db.chats.put(chat);
        updateTokenCountDisplay();
      }
    });
    
    // 显示隐藏消息开关实时生效
    document.getElementById('show-hidden-msg-toggle').addEventListener('change', (e) => {
      const chat = state.chats[state.activeChatId];
      if (chat) {
        chat.settings.showHiddenMessages = e.target.checked;
        db.chats.put(chat); // 立即保存到数据库
        renderChatInterface(state.activeChatId); // 立即刷新聊天区域显示
      }
    });

    document.getElementById('import-data-input').addEventListener('change', e => handleSmartImport(e.target.files[0]));
    document.getElementById('import-card-input').addEventListener('change', handleCardImport);

    // 批量导入模态框事件监听
    document.getElementById('select-all-import-cards')?.addEventListener('change', (e) => {
      const checkboxes = document.querySelectorAll('.batch-import-card-checkbox');
      checkboxes.forEach(cb => {
        cb.checked = e.target.checked;
        const cardId = cb.dataset.cardId;
        const card = pendingImportCards.find(c => c.id === cardId);
        if (card) card.selected = e.target.checked;
      });
    });

    document.getElementById('confirm-batch-import-btn')?.addEventListener('click', confirmBatchImport);
    document.getElementById('cancel-batch-import-btn')?.addEventListener('click', cancelBatchImport);

    // ============================================================
    // ▼▼▼ 全局安全返回与变量清理系统 (防炸群/防串台) ▼▼▼
    // ============================================================

    // 1. 定义通用清理函数 (所有“退出/返回”操作都应该调用它)
    function forceGlobalCleanup() {
      console.log("执行全局变量清理...");

      // A. 清理回复/引用状态
      if (typeof cancelReplyMode === 'function') cancelReplyMode();
      currentReplyContext = null;

      // B. 清理多选/编辑模式
      if (typeof exitSelectionMode === 'function') exitSelectionMode();

      // C. 清理定时器 (防止外卖/游戏倒计时在后台报错)
      if (typeof cleanupWaimaiTimers === 'function') cleanupWaimaiTimers();
      if (typeof stopAutoBackupTimer === 'function') stopAutoBackupTimer(); // 如果有自动备份

      // D. 强制关闭悬浮层/面板
      const gomokuOverlay = document.getElementById('gomoku-overlay');
      if (gomokuOverlay) {
        gomokuOverlay.classList.remove('visible');
        // 重置五子棋状态，防止下次打开卡死
        if (state.activeChatId && gomokuState[state.activeChatId]) {
          gomokuState[state.activeChatId].isActive = false;
        }
      }

      const stickerPanel = document.getElementById('sticker-panel');
      if (stickerPanel) stickerPanel.classList.remove('visible');

      const musicPanel = document.getElementById('music-playlist-panel');
      if (musicPanel) musicPanel.classList.remove('visible');

      // E. 清理全局临时变量 (最重要的一步！)
      ruleCache = {};
      window.invalidateRenderingRuleCache?.();
      activeMessageTimestamp = null;
      activeTransferTimestamp = null;
      //lastRawAiResponse = ''; 
      //lastResponseTimestamps = [];

      // F. 重置 UI 样式
      applyScopedCss('', '#chat-messages', 'custom-bubble-style');
      applyScopedCss('', '#settings-preview-area', 'preview-bubble-style');

      const typingIndicator = document.getElementById('typing-indicator');
      if (typingIndicator) typingIndicator.style.display = 'none';

      // G. 核心：解除当前聊天绑定
      state.activeChatId = null;
    }

    // 2. 绑定：聊天界面 -> 返回列表
    document.getElementById('back-to-list-btn').addEventListener('click', () => {
      forceGlobalCleanup(); // 执行清理
      showScreen('chat-list-screen'); // 切换画面
    });

    // 历史模式返回最新
    const returnToLatestBtn = document.getElementById('return-to-latest-btn');
    if (returnToLatestBtn) {
      returnToLatestBtn.addEventListener('click', () => {
        if (state.activeChatId) {
          renderChatInterface(state.activeChatId);
        }
      });
    }

    // 3. 绑定：狼人杀 -> 退出游戏
    document.getElementById('exit-werewolf-game-btn').addEventListener('click', async () => {
      const confirmed = await showCustomConfirm('退出游戏', '确定要退出当前这局狼人杀吗？游戏进度将不会被保存。', {
        confirmButtonClass: 'btn-danger'
      });
      if (confirmed) {
        werewolfGameState.isActive = false;

        // 如果是群聊模式，返回聊天界面（不清理activeChatId，因为还在群里）
        if (werewolfGameState.chatId) {
          showScreen('chat-interface-screen');
        } else {
          // 如果是全局模式，返回主页（执行清理！）
          forceGlobalCleanup();
          showScreen('home-screen');
        }
      }
    });

    // 4. 绑定：绿江/支付宝/设置 -> 返回主页 (自动查找并绑定)
    // 因为这些按钮在HTML里没有ID，我们用选择器批量绑定“安全锁”
    const safeBackSelectors = [
      '#green-river-screen .gr-icon-btn', // 绿江返回
      '#alipay-screen .back-btn',         // 支付宝返回
      '#api-settings-screen .back-btn',   // API设置返回
      '#wallpaper-screen .back-btn',      // 外观设置返回
      '#font-settings-screen .back-btn',  // 字体设置返回
      '#tutorial-screen .back-btn'        // 教程返回
    ];

    safeBackSelectors.forEach(selector => {
      const btn = document.querySelector(selector);
      if (btn) {
        // 移除旧的 inline onclick (如果有冲突的话)，或者直接追加
        // 这里我们追加一个清理操作，它会在 onclick 跳转之前或同时执行
        btn.addEventListener('click', () => {
          forceGlobalCleanup();
          // 注意：原本的 showScreen('home-screen') 写在 HTML onclick 里，依然会执行
          // 这里只是额外加了一道保险
        });
      }
    });

    // ============================================================


    document.getElementById('add-chat-btn').addEventListener('click', async () => {

      const choice = await showChoiceModal('创建新聊天', [{
        text: '手动创建角色',
        value: 'manual'
      },
      {
        text: '从角色卡导入 (.json/.png)',
        value: 'import_card'
      },
      {
        text: '导入文件（仅TXT、DOCX、ZIP，ZIP也只解析TXT和DOCX）',
        value: 'import_file'
      }
      ]);

      if (choice === 'manual') {

        const remarkName = await showCustomPrompt('创建新聊天 (第1/2步)', '请输入你想为Ta设置的【备注名】');
        if (!remarkName || !remarkName.trim()) return;

        const originalName = await showCustomPrompt('创建新聊天 (第2/2步)', '请输入Ta的【本名】');
        if (!originalName || !originalName.trim()) return;


        const newChatId = 'chat_' + Date.now();
        const newChat = {
          id: newChatId,
          name: remarkName.trim(),
          originalName: originalName.trim(),
          isGroup: false,
          isPinned: false,
          unreadCount: 0,
          relationship: {
            status: 'friend',
            blockedTimestamp: null,
            applicationReason: ''
          },
          status: {
            text: '在线',
            lastUpdate: Date.now(),
            isBusy: false
          },
          settings: {
            aiPersona: '这是一个通过手动创建的角色。',
            myPersona: '我是谁呀。',
            myNickname: '我',
            maxMemory: 10,
            aiAvatar: defaultAvatar,
            myAvatar: defaultAvatar,
            background: '',
            theme: 'default',
            fontSize: 13,
            customCss: '',
            linkedWorldBookIds: [],
            aiAvatarLibrary: [],
            myAvatarLibrary: [],
            enableBackgroundActivity: true,
            actionCooldownMinutes: 15,
            enableTimePerception: true,
            isOfflineMode: false,
            offlineMinLength: 100,
            offlineMaxLength: 300,
            offlinePresetId: null,
            offlineContinuousLayout: false,
            timeZone: 'Asia/Shanghai',
            myPhoneLockScreenEnabled: false,
            myPhoneLockScreenPassword: '',
            userStatus: {
              text: '在线',
              lastUpdate: Date.now(),
              isBusy: false
            }
          },
          history: [],
          musicData: {
            totalTime: 0
          },
          longTermMemory: [],
          thoughtsHistory: []
        };
        window.applyDefaultChatSettings?.(newChat);
        state.chats[newChatId] = newChat;
        await db.chats.put(newChat);
        renderChatList();

      } else if (choice === 'import_card') {

        try {

          await requirePinActivation();


          document.getElementById('import-card-input').click();

        } catch (error) {

          console.warn("角色卡导入被取消:", error.message);
        }

      } else if (choice === 'import_file') {
        // 导入文件（非酒馆）
        await handleCharacterFileImport();
      }
    });



    document.getElementById('add-group-chat-btn').addEventListener('click', window.openContactPickerForGroupCreate);

    document.getElementById('transfer-cancel-btn').addEventListener('click', () => document.getElementById('transfer-modal').classList.remove('visible'));
    document.getElementById('transfer-confirm-btn').addEventListener('click', sendUserTransfer);

    document.getElementById('listen-together-btn').addEventListener('click', handleListenTogetherClick);
    document.getElementById('music-sync-btn')?.addEventListener('click', openMusicSyncSettings);
    document.getElementById('music-exit-btn').addEventListener('click', () => endListenTogetherSession(true));
    document.getElementById('music-return-btn').addEventListener('click', returnToChat);
    document.getElementById('music-play-pause-btn').addEventListener('click', togglePlayPause);
    document.getElementById('music-next-btn').addEventListener('click', playNext);
    document.getElementById('music-prev-btn').addEventListener('click', playPrev);
    document.getElementById('music-mode-btn').addEventListener('click', changePlayMode);
    document.getElementById('music-playlist-btn').addEventListener('click', () => {
      updatePlaylistUI();
      document.getElementById('music-playlist-panel').classList.add('visible');
    });
    document.getElementById('close-playlist-btn').addEventListener('click', () => document.getElementById('music-playlist-panel').classList.remove('visible'));
    document.getElementById('manage-playlist-btn')?.addEventListener('click', togglePlaylistManagementMode);
    document.getElementById('select-all-playlist-checkbox').addEventListener('change', handleSelectAllPlaylistItems);
    document.getElementById('delete-selected-songs-btn').addEventListener('click', executeDeleteSelectedSongs);
    document.getElementById('upload-selected-to-catbox-btn').addEventListener('click', executeBatchUploadToCatbox);
    
    // 播放列表“更多”操作聚合菜单（无任何 Emoji）
    document.getElementById('playlist-more-actions-btn')?.addEventListener('click', async () => {
      const choice = await showChoiceModal('播放列表选项', [
        { text: '上传/添加歌曲', value: 'upload' },
        { text: '批量管理', value: 'manage' },
        { text: '歌单管理', value: 'playlist_mgr' },
        { text: '音乐账号', value: 'account' },
        { text: '清理失效歌曲', value: 'cleanup' }
      ]);

      if (!choice) return;

      if (choice === 'upload') {
        const uploadChoice = await showChoiceModal('选择添加方式', [
          { text: '本地音频文件', value: 'local' },
          { text: '网络音频链接 (URL)', value: 'url' }
        ]);
        if (uploadChoice === 'local') {
          document.getElementById('local-song-upload-input').click();
        } else if (uploadChoice === 'url') {
          addSongFromURL();
        }
      } else if (choice === 'manage') {
        togglePlaylistManagementMode();
      } else if (choice === 'playlist_mgr') {
        if (typeof openPlaylistManager === 'function') openPlaylistManager();
      } else if (choice === 'account') {
        if (typeof openMusicAccountCenter === 'function') openMusicAccountCenter();
      } else if (choice === 'cleanup') {
        if (typeof cleanupInvalidSongs === 'function') cleanupInvalidSongs();
      }
    });

    // 兼容历史上传按钮引用（无 Emoji）
    document.getElementById('add-song-upload-btn')?.addEventListener('click', async () => {
      const choice = await showChoiceModal('选择添加方式', [
        { text: '本地音频文件', value: 'local' },
        { text: '网络音频链接 (URL)', value: 'url' }
      ]);
      if (choice === 'local') {
        document.getElementById('local-song-upload-input').click();
      } else if (choice === 'url') {
        addSongFromURL();
      }
    });
    
    document.getElementById('local-song-upload-input').addEventListener('change', addSongFromLocal);

    document.getElementById('playlist-body').addEventListener('click', (e) => {
      const target = e.target;
      const trackIndex = parseInt(target.dataset.index);

      if (isNaN(trackIndex)) return;

      if (target.classList.contains('album-art-btn')) {
        handleChangeAlbumArt(trackIndex);
      } else if (target.classList.contains('lyrics-btn')) {
        handleManualLrcImport(trackIndex);
      } else if (target.classList.contains('bg-btn')) {
        handleChangeBackground(trackIndex);
      } else if (target.classList.contains('delete-track-btn')) {
        deleteTrack(trackIndex);
      }
    });

    audioPlayer.addEventListener('ended', async () => { // 1. 在这里添加 async
      document.getElementById('vinyl-view').classList.remove('spinning');

      // 2. 保持 playNext(true) 不变，这样它就不会发送“用户切歌”的错误提示
      playNext(true);

      // 3. 等待 playNext 执行完毕，确保 musicState.currentIndex 已经更新
      //    (注意：playNext 不是异步的，但 playSong 是。不过 playNext 会同步更新 currentIndex)
      //    为了保险起见，我们稍微等待一下确保状态已更新。
      await new Promise(resolve => setTimeout(resolve, 50));

      // 4. 手动添加一条“自动换歌”的系统提示
      const track = musicState.playlist[musicState.currentIndex];
      if (track && musicState.isActive && musicState.activeChatId) {
        const chatIds = musicState.multiSyncEnabled ? musicState.syncedChatIds : [musicState.activeChatId];
        for (const chatId of [...new Set(chatIds || [])]) {
          const chat = state.chats[chatId];
          if (chat) {
            const systemMessage = {
              role: 'system',
              content: `[系统提示：上一首歌曲播放完毕，已自动为你切换到《${track.name}》 - ${track.artist}]`,
              timestamp: Date.now(),
              isHidden: true // 这条消息用户看不见，但AI在下次回复时会读到
            };
            chat.history.push(systemMessage);
            await db.chats.put(chat); // 异步保存到数据库
          }
        }
      }
    });





    const chatInput = document.getElementById('chat-input');


    document.getElementById('send-btn').addEventListener('click', () => {
      if (window.PhoneWorks?.blocked(state.activeChatId)) return;
      playSilentAudio();
      let content = chatInput.value.trim();
      if (!content || !state.activeChatId) return;

      const chat = state.chats[state.activeChatId];
      if (window.CharacterBond && !chat.isGroup) {
        content = window.CharacterBond.normalizePetMention(content, chat);
      }
      if (content.startsWith('/n ') || content.startsWith('/旁白 ')) {
        const narrationText = content.replace(/^\/n\s+|^\/旁白\s+/, '');
        if (!narrationText.trim()) return;

        const msg = {
          role: 'system', // 设为 system 居中显示
          type: 'narration',
          content: narrationText,
          timestamp: Date.now()
        };

        // 保存并渲染
        chat.history.push(msg);
        db.chats.put(chat);
        appendMessage(msg, chat);

        chatInput.value = '';
        chatInput.style.height = 'auto';
        chatInput.focus();
        return; // 阻止发送普通消息
      }
      addUserChatText(chat, content, currentReplyContext).catch(error => {
        console.error('保存聊天消息失败:', error);
      });


      chatInput.value = '';
      chatInput.style.height = 'auto';
      chatInput.focus();
      cancelReplyMode();
      document.body.classList.remove('chat-actions-expanded');
    });
    document.getElementById('wait-reply-btn').addEventListener('click', () => triggerAiResponse({ manual: true, apiAction: '等待回复', apiTrigger: '点等待回复' }));
    chatInput.addEventListener('keypress', (e) => {
      if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        document.getElementById('send-btn').click();
      }
    });

    // ========================================
    // 表情包智能匹配功能
    // ========================================
    let smartMatchDebounceTimer = null;
    const smartMatchPanel = document.getElementById('smart-sticker-match-panel');
    const smartMatchGrid = document.getElementById('smart-sticker-match-grid');
    const smartMatchPagesMode = document.getElementById('smart-sticker-mode-pages');
    const smartMatchScrollMode = document.getElementById('smart-sticker-mode-scroll');
    const smartMatchPagination = document.getElementById('smart-sticker-match-pagination');
    const smartMatchPrevious = document.getElementById('smart-sticker-match-prev');
    const smartMatchNext = document.getElementById('smart-sticker-match-next');
    const smartMatchStatus = document.getElementById('smart-sticker-match-status');
    const smartMatchPreferenceKey = 'ephone.smartStickerMatchMode';
    let smartMatchMode = 'pages';
    try {
      if (localStorage.getItem(smartMatchPreferenceKey) === 'scroll') smartMatchMode = 'scroll';
    } catch (_) { /* 存储不可用时仍可在本次使用中切换。 */ }
    let smartMatchResults = [];
    let smartMatchChat = null;
    let smartMatchInput = '';
    let smartMatchPage = 0;
    let smartMatchPageSize = 1;
    function updateSmartMatchModeButtons() {
      smartMatchPagesMode.setAttribute('aria-pressed', String(smartMatchMode === 'pages'));
      smartMatchScrollMode.setAttribute('aria-pressed', String(smartMatchMode === 'scroll'));
    }
    updateSmartMatchModeButtons();

    function renderSmartStickerMatches() {
      if (!smartMatchResults.length || !smartMatchChat) return;
      smartMatchPanel.style.display = 'block';
      smartMatchPanel.dataset.mode = smartMatchMode;
      smartMatchPagination.hidden = smartMatchMode !== 'pages';
      // 每张70px，间隔10px；按可用宽度分页，窄屏也不会裁掉当前页的表情。
      smartMatchPageSize = Math.max(1, Math.floor((smartMatchGrid.clientWidth + 10) / 80));
      const pageCount = Math.ceil(smartMatchResults.length / smartMatchPageSize);
      smartMatchPage = Math.max(0, Math.min(smartMatchPage, pageCount - 1));
      const visibleMatches = smartMatchMode === 'scroll' ? smartMatchResults :
        smartMatchResults.slice(smartMatchPage * smartMatchPageSize, (smartMatchPage + 1) * smartMatchPageSize);
      smartMatchGrid.replaceChildren();
      visibleMatches.forEach(({ sticker }) => {
        const stickerItem = document.createElement('button');
        stickerItem.type = 'button';
        stickerItem.className = 'sticker-item';
        stickerItem.setAttribute('aria-label', `发送表情：${sticker.name}`);
        const image = document.createElement('div');
        image.className = 'sticker-image-container';
        image.style.backgroundImage = `url(${JSON.stringify(sticker.url)})`;
        const name = document.createElement('div');
        name.className = 'sticker-name';
        name.textContent = sticker.name;
        stickerItem.append(image, name);
        stickerItem.addEventListener('click', () => {
          if (state.activeChatId !== smartMatchChat.id || chatInput.value.trim() !== smartMatchInput ||
              !smartMatchChat.settings.enableStickerSmartMatch) return;
          sendSmartMatchedSticker(sticker, smartMatchChat);
        });
        smartMatchGrid.appendChild(stickerItem);
      });
      smartMatchGrid.scrollLeft = 0;
      smartMatchStatus.textContent = `${smartMatchPage + 1}/${pageCount}`;
      smartMatchPrevious.disabled = smartMatchPage === 0;
      smartMatchNext.disabled = smartMatchPage === pageCount - 1;
    }

    function setSmartMatchMode(mode) {
      if (smartMatchMode === mode) return;
      smartMatchMode = mode;
      updateSmartMatchModeButtons();
      try { localStorage.setItem(smartMatchPreferenceKey, smartMatchMode); } catch (_) {}
      smartMatchPage = 0;
      renderSmartStickerMatches();
    }
    smartMatchPagesMode.addEventListener('click', () => setSmartMatchMode('pages'));
    smartMatchScrollMode.addEventListener('click', () => setSmartMatchMode('scroll'));
    smartMatchPrevious.addEventListener('click', () => {
      smartMatchPage--;
      renderSmartStickerMatches();
    });
    smartMatchNext.addEventListener('click', () => {
      smartMatchPage++;
      renderSmartStickerMatches();
    });
    if (typeof ResizeObserver !== 'undefined') {
      new ResizeObserver(() => {
        if (smartMatchPanel.style.display === 'none' || smartMatchMode !== 'pages') return;
        const size = Math.max(1, Math.floor((smartMatchGrid.clientWidth + 10) / 80));
        if (size !== smartMatchPageSize) {
          smartMatchPage = Math.floor(smartMatchPage * smartMatchPageSize / size);
          renderSmartStickerMatches();
        }
      }).observe(smartMatchGrid);
    }

    // 输入框输入事件监听
    chatInput.addEventListener('input', () => {
      // 清除之前的定时器
      if (smartMatchDebounceTimer) {
        clearTimeout(smartMatchDebounceTimer);
      }
      smartMatchPanel.style.display = 'none';
      smartMatchResults = [];

      // 检查是否启用智能匹配
      if (!state.activeChatId) return;
      const chat = state.chats[state.activeChatId];
      if (!chat || !chat.settings.enableStickerSmartMatch) {
        smartMatchPanel.style.display = 'none';
        return;
      }

      const inputText = chatInput.value.trim();
      
      // 如果输入为空，隐藏面板
      if (!inputText) {
        smartMatchPanel.style.display = 'none';
        return;
      }

      // 防抖：延迟300ms后执行匹配
      smartMatchDebounceTimer = setTimeout(() => {
        if (state.activeChatId !== chat.id || chatInput.value.trim() !== inputText ||
            !chat.settings.enableStickerSmartMatch) return;
        performSmartStickerMatch(inputText, chat);
      }, 300);
    });

    // 执行智能匹配
    function performSmartStickerMatch(inputText, chat) {
      // 获取当前聊天的表情包分类
      const categoryId = chat.settings.stickerCategoryId;
      let availableStickers = [];

      if (categoryId) {
        // 使用指定分类的表情包
        const category = state.stickerCategories.find(c => c.id === categoryId);
        if (category) {
          availableStickers = state.userStickers.filter(s => s.categoryId === categoryId);
        }
      } else {
        // 使用所有表情包
        availableStickers = state.userStickers;
      }

      if (availableStickers.length === 0) {
        smartMatchPanel.style.display = 'none';
        return;
      }

      // 简单的关键词匹配算法
      const matches = [];
      const keywords = inputText.toLowerCase().split(/\s+/);

      availableStickers.forEach(sticker => {
        if (!sticker.name) return;
        
        const stickerName = sticker.name.toLowerCase();
        let score = 0;

        // 计算匹配分数
        keywords.forEach(keyword => {
          if (stickerName.includes(keyword)) {
            score += keyword.length;
          }
        });

        // 完全匹配加分
        if (stickerName === inputText.toLowerCase()) {
          score += 100;
        }

        // 包含完整输入文本加分
        if (stickerName.includes(inputText.toLowerCase())) {
          score += 50;
        }

        if (score > 0) {
          matches.push({ sticker, score });
        }
      });

      // 保留全部匹配结果，由分页或滑动模式控制浏览。
      matches.sort((a, b) => b.score - a.score);

      if (matches.length === 0) {
        smartMatchPanel.style.display = 'none';
        return;
      }

      smartMatchResults = matches;
      smartMatchChat = chat;
      smartMatchInput = inputText;
      smartMatchPage = 0;
      renderSmartStickerMatches();
    }

    // 发送智能匹配的表情包
    function sendSmartMatchedSticker(sticker, chat) {
      const msg = {
        role: 'user',
        type: 'sticker',
        content: sticker.url,  // 使用content字段存储URL
        meaning: sticker.name,  // 使用meaning字段存储名称
        timestamp: Date.now()
      };

      appendMessage(msg, chat);
      chat.history.push(msg);
      db.chats.put(chat);
      renderChatList();

      // 清空输入框并隐藏匹配面板
      chatInput.value = '';
      chatInput.style.height = 'auto';
      smartMatchPanel.style.display = 'none';
      chatInput.focus();
    }

    // 点击其他地方隐藏匹配面板
    document.addEventListener('click', (e) => {
      if (!smartMatchPanel.contains(e.target) && e.target !== chatInput) {
        smartMatchPanel.style.display = 'none';
      }
    });
    // ========================================
    // 表情包智能匹配功能结束
    // ========================================


    // --- 锁屏壁纸上传处理开始 ---
    const lockWallpaperInput = document.getElementById('lock-wallpaper-input');
    if (lockWallpaperInput) {
      lockWallpaperInput.addEventListener('change', async (event) => {
        const file = event.target.files[0];
        if (file) {
          const base64Url = await new Promise((res, rej) => {
            const reader = new FileReader();
            reader.onload = () => res(reader.result);
            reader.onerror = () => rej(reader.error);
            reader.readAsDataURL(file);
          });
          const preview = document.getElementById('lock-wallpaper-preview');
          preview.style.backgroundImage = `url(${base64Url})`;
          preview.textContent = '';
          preview.dataset.tempUrl = base64Url;
          event.target.value = null;
        }
      });
    }

    const uploadLockWallpaperUrlBtn = document.getElementById('upload-lock-wallpaper-url-btn');
    if (uploadLockWallpaperUrlBtn) {
      uploadLockWallpaperUrlBtn.addEventListener('click', async () => {
        const url = await showCustomPrompt("网络图片", "请输入锁屏壁纸的URL", "", "url");
        if (url && url.trim()) {
          const preview = document.getElementById('lock-wallpaper-preview');
          preview.style.backgroundImage = `url(${url})`;
          preview.textContent = '';
          preview.dataset.tempUrl = url;
        }
      });
    }
    
    // 全局锁屏壁纸重置按钮
    const resetLockWallpaperBtn = document.getElementById('reset-lock-wallpaper-btn');
    if (resetLockWallpaperBtn) {
      resetLockWallpaperBtn.addEventListener('click', () => {
        const preview = document.getElementById('lock-wallpaper-preview');
        preview.style.backgroundImage = '';
        preview.textContent = '无';
        preview.dataset.tempUrl = 'reset';
      });
    }

    const myphoneLockWallpaperInput = document.getElementById('myphone-lock-wallpaper-input');
    if (myphoneLockWallpaperInput) {
      myphoneLockWallpaperInput.addEventListener('change', async (event) => {
        const file = event.target.files[0];
        if (file) {
          const base64Url = await new Promise((res, rej) => {
            const reader = new FileReader();
            reader.onload = () => res(reader.result);
            reader.onerror = () => rej(reader.error);
            reader.readAsDataURL(file);
          });
          const preview = document.getElementById('myphone-lock-wallpaper-preview');
          preview.style.backgroundImage = `url(${base64Url})`;
          preview.textContent = '';
          preview.dataset.tempUrl = base64Url;
          event.target.value = null;
        }
      });
    }

    const myphoneUploadLockWallpaperUrlBtn = document.getElementById('myphone-upload-lock-wallpaper-url-btn');
    if (myphoneUploadLockWallpaperUrlBtn) {
      myphoneUploadLockWallpaperUrlBtn.addEventListener('click', async () => {
        const url = await showCustomPrompt("网络图片", "请输入MyPhone锁屏壁纸的URL", "", "url");
        if (url && url.trim()) {
          const preview = document.getElementById('myphone-lock-wallpaper-preview');
          preview.style.backgroundImage = `url(${url})`;
          preview.textContent = '';
          preview.dataset.tempUrl = url;
        }
      });
    }
    
    // MyPhone锁屏壁纸重置按钮
    const myphoneResetLockWallpaperBtn = document.getElementById('myphone-reset-lock-wallpaper-btn');
    if (myphoneResetLockWallpaperBtn) {
      myphoneResetLockWallpaperBtn.addEventListener('click', () => {
        const preview = document.getElementById('myphone-lock-wallpaper-preview');
        preview.style.backgroundImage = 'linear-gradient(135deg, #667eea 0%, #764ba2 100%)';
        preview.textContent = '默认壁纸';
        preview.dataset.tempUrl = 'reset';
      });
    }
    // --- 锁屏壁纸上传处理结束 ---

    document.getElementById('wallpaper-upload-input').addEventListener('change', async (event) => {
      const file = event.target.files[0];
      if (file) {

        const base64Url = await new Promise((res, rej) => {
          const reader = new FileReader();
          reader.onload = () => res(reader.result);
          reader.onerror = () => rej(reader.error);
          reader.readAsDataURL(file);
        });


        newWallpaperBase64 = base64Url;


        renderWallpaperScreen();


        if (state.apiConfig.imgbbEnable && state.apiConfig.imgbbApiKey) {

          (async () => {
            try {
              console.log("[ImgBB] 后台开始上传壁纸...");

              const imageUrl = await uploadImageToImgBB(base64Url);


              if (newWallpaperBase64 === base64Url) {
                newWallpaperBase64 = imageUrl; // 悄悄地将变量更新为 URL
                console.log("[ImgBB] 后台壁纸上传成功，临时变量已更新为 URL。");
              } else {
                console.log("[ImgBB] 后台壁纸上传完成，但用户已更改选择，放弃更新。");
              }
            } catch (uploadError) {

              console.error("后台壁纸上传失败:", uploadError.message);

            }
          })();
        }


        event.target.value = null;
      }
    });

    document.getElementById('save-wallpaper-btn').addEventListener('click', async () => {

      if (newWallpaperBase64) {
        state.globalSettings.wallpaper = newWallpaperBase64;
      }




      state.globalSettings.globalCss = document.getElementById('global-css-input').value.trim();
      state.globalSettings.notificationSoundUrl = document.getElementById('notification-sound-url-input').value.trim();
      state.globalSettings.notificationVolume = parseInt(document.getElementById('notification-volume-slider').value) / 100;
      state.globalSettings.apiMaxTokens = parseInt(document.getElementById('api-max-tokens-input').value) || 0;
      state.globalSettings.showStatusBar = document.getElementById('status-bar-toggle-switch').checked;
      state.globalSettings.showSeconds = document.getElementById('global-show-seconds-switch').checked;

      state.globalSettings.showPhoneFrame = document.getElementById('phone-frame-toggle-switch').checked;
      state.globalSettings.enableMinimalChatUI = document.getElementById('minimal-chat-ui-switch').checked;
      state.globalSettings.alwaysShowMusicIsland = document.getElementById('dynamic-island-music-toggle-switch').checked;
      state.globalSettings.detachStatusBar = document.getElementById('detach-status-bar-switch').checked;
      state.globalSettings.cleanChatDetail = document.getElementById('clean-chat-detail-switch').checked;
      state.globalSettings.cleanApiSettings = document.getElementById('clean-api-settings-switch').checked;
      state.globalSettings.lockInterfaceZoom = document.getElementById('lock-interface-zoom-switch').checked;
      state.globalSettings.allowPreviewZoom = document.getElementById('allow-preview-zoom-switch').checked;
      state.globalSettings.apiStyleBeautify = document.getElementById('api-style-beautify-switch').checked;
      state.globalSettings.dropdownPopupMode = document.getElementById('dropdown-popup-mode-switch').checked;
      state.globalSettings.memoryDialogStyle = document.getElementById('memory-dialog-style-switch').checked;
      state.globalSettings.showThoughtChainInChat = document.getElementById('global-show-thought-chain-switch').checked;
      state.globalSettings.lockScreenEnabled = document.getElementById('lock-screen-toggle').checked;
      state.globalSettings.lockScreenBypassEnabled = document.getElementById('lock-screen-bypass-toggle').checked;
      state.globalSettings.lockScreenPassword = document.getElementById('lock-screen-password-input').value.trim();

      const lockPreview = document.getElementById('lock-wallpaper-preview');
      if (lockPreview.dataset.tempUrl) {
        if (lockPreview.dataset.tempUrl === 'reset') {
            state.globalSettings.lockScreenWallpaper = '';
        } else {
            state.globalSettings.lockScreenWallpaper = lockPreview.dataset.tempUrl;
        }
      }
      await (window.saveSettingsRecord ? window.saveSettingsRecord(db.globalSettings, state.globalSettings) : db.globalSettings.put(state.globalSettings));
      window.applyInterfaceZoomSettings?.();


      applyGlobalWallpaper();
      applyCPhoneWallpaper();
      applyMyPhoneWallpaper();
      newWallpaperBase64 = null;

      applyAppIcons();
      applyCPhoneAppIcons();
      applyMyPhoneAppIconsGlobal();

      applyGlobalCss(state.globalSettings.globalCss);
      applyStatusBarVisibility();
      applyMinimalChatUI(state.globalSettings.enableMinimalChatUI);
      if (typeof applyApiStyleBeautify === 'function') applyApiStyleBeautify();
      initLockScreen();
      alert('外观设置已保存并应用！');
      showScreen('home-screen');
    });


    const secondaryApiPresetSelect = document.getElementById('secondary-api-preset-select');
    if (secondaryApiPresetSelect) {
      secondaryApiPresetSelect.addEventListener('change', window.handleSecondaryApiPresetSelectionChange);
    }
    const saveSecondaryApiPresetBtn = document.getElementById('save-secondary-api-preset-btn');
    if (saveSecondaryApiPresetBtn) {
      saveSecondaryApiPresetBtn.addEventListener('click', window.saveSecondaryApiPreset);
    }
    const deleteSecondaryApiPresetBtn = document.getElementById('delete-secondary-api-preset-btn');
    if (deleteSecondaryApiPresetBtn) {
      deleteSecondaryApiPresetBtn.addEventListener('click', window.deleteSecondaryApiPreset);
    }

    const messagesView = document.getElementById('messages-view');
    messagesView.addEventListener('scroll', () => {

      const {
        scrollTop,
        scrollHeight,
        clientHeight
      } = messagesView;



      if (scrollHeight - scrollTop - clientHeight < clientHeight) {

        if (!isLoadingMoreChats) {

          loadMoreChats();
        }
      }
    });


    const saveApiSettingsButton = document.getElementById('save-api-settings-btn');
    saveApiSettingsButton.addEventListener('click', async () => {
      if (saveApiSettingsButton.dataset.saving === 'true') return;
      const originalSaveText = saveApiSettingsButton.textContent;
      saveApiSettingsButton.dataset.saving = 'true';
      saveApiSettingsButton.classList.add('is-saving');
      saveApiSettingsButton.setAttribute('aria-disabled', 'true');
      saveApiSettingsButton.textContent = '保存中…';

      let saveStage = 'API 配置';
      let apiConfigSaved = false;
      let allSettingsSaved = false;
      let saveFeedbackTitle = '';
      let saveFeedbackMessage = '';
      const legacySettingsErrors = [];
      const pendingLegacySettings = [];
      const saveLegacySetting = (key, value) => pendingLegacySettings.push([key, String(value)]);
      const flushLegacySettings = () => {
        for (const [key, value] of pendingLegacySettings.splice(0)) {
          try {
            localStorage.setItem(key, value);
          } catch (error) {
            console.error(`保存本地兼容设置 ${key} 失败:`, error);
            legacySettingsErrors.push({ key, error });
          }
        }
      };
      const describeSaveError = error => error?.name === 'QuotaExceededError'
        ? '浏览器存储空间不足。请先备份数据，再清理不需要的内容。'
        : `${error?.name || '错误'}：${error?.message || String(error)}`;
      const escapeModalText = value => String(value).replace(/[&<>"']/g, character => ({
        '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
      })[character]);
      const applySavedSetting = (name, action) => {
        try {
          action();
        } catch (error) {
          console.error(`应用${name}失败:`, error);
          legacySettingsErrors.push({ key: name, error });
        }
      };

      try {

      const nextApiConfig = { ...state.apiConfig };
      if (window.EmbeddingApiSettings) {
        nextApiConfig.embeddingConfig = window.EmbeddingApiSettings.read();
        window.EmbeddingApiSettings.validate(nextApiConfig.embeddingConfig);
      }

      nextApiConfig.proxyUrl = document.getElementById('proxy-url').value.trim();
      nextApiConfig.apiKey = document.getElementById('api-key').value.trim();
      // 优先使用手写输入框的值，如果为空则使用下拉框的值
      const modelInput = document.getElementById('model-input').value.trim();
      nextApiConfig.model = modelInput || document.getElementById('model-select').value;
      Object.assign(nextApiConfig, window.ttsSettings.readApi());
      nextApiConfig.minimaxGroupId = document.getElementById('minimax-group-id').value.trim();
      nextApiConfig.minimaxApiKey = document.getElementById('minimax-api-key').value.trim();
      nextApiConfig.minimaxModel = document.getElementById('minimax-model-select').value;
      const domainSelect = document.getElementById('minimax-domain-select');
      if (domainSelect) {
        nextApiConfig.minimaxDomain = domainSelect.value;
        saveLegacySetting('minimax-domain', domainSelect.value);
      }
      saveLegacySetting('minimax-group-id', nextApiConfig.minimaxGroupId);
      saveLegacySetting('minimax-api-key', nextApiConfig.minimaxApiKey);
      saveLegacySetting('minimax-model', nextApiConfig.minimaxModel);
      nextApiConfig.secondaryProxyUrl = document.getElementById('secondary-proxy-url').value.trim();
      nextApiConfig.secondaryApiKey = document.getElementById('secondary-api-key').value.trim();
      // 优先使用手写输入框的值，如果为空则使用下拉框的值
      const secondaryModelInput = document.getElementById('secondary-model-input').value.trim();
      nextApiConfig.secondaryModel = secondaryModelInput || document.getElementById('secondary-model-select').value;
      
      nextApiConfig.backgroundProxyUrl = document.getElementById('background-proxy-url').value.trim();
      nextApiConfig.backgroundApiKey = document.getElementById('background-api-key').value.trim();
      // 优先使用手写输入框的值，如果为空则使用下拉框的值
      const backgroundModelInput = document.getElementById('background-model-input').value.trim();
      nextApiConfig.backgroundModel = backgroundModelInput || document.getElementById('background-model-select').value;
      
      // 识图API
      nextApiConfig.visionProxyUrl = document.getElementById('vision-proxy-url').value.trim();
      nextApiConfig.visionApiKey = document.getElementById('vision-api-key').value.trim();
      const visionModelInput = document.getElementById('vision-model-input').value.trim();
      nextApiConfig.visionModel = visionModelInput || document.getElementById('vision-model-select').value;
      
      // 情侣空间API
      nextApiConfig.couplespaceProxyUrl = document.getElementById('couplespace-proxy-url').value.trim();
      nextApiConfig.couplespaceApiKey = document.getElementById('couplespace-api-key').value.trim();
      const couplespaceModelInput = document.getElementById('couplespace-model-input').value.trim();
      nextApiConfig.couplespaceModel = couplespaceModelInput || document.getElementById('couplespace-model-select').value;

      const imgbbEnable = document.getElementById('imgbb-enable-switch').checked;
      const imgbbApiKey = document.getElementById('imgbb-api-key').value.trim();
      const catboxEnable = document.getElementById('catbox-enable-switch').checked;
      const catboxUserHash = document.getElementById('catbox-userhash').value.trim();


      nextApiConfig.imgbbEnable = imgbbEnable;
      nextApiConfig.imgbbApiKey = imgbbApiKey;
      nextApiConfig.catboxEnable = catboxEnable;
      nextApiConfig.catboxUserHash = catboxUserHash;


      saveLegacySetting('imgbb-enabled', imgbbEnable);
      saveLegacySetting('imgbb-api-key', imgbbApiKey);
      saveLegacySetting('catbox-enabled', catboxEnable);
      saveLegacySetting('catbox-userhash', catboxUserHash);

      // 识图Token优化开关
      const imageTokenOptimize = document.getElementById('image-token-optimize-switch').checked;
      nextApiConfig.imageTokenOptimize = imageTokenOptimize;
      saveLegacySetting('image-token-optimize', imageTokenOptimize);

      const githubEnable = document.getElementById('github-enable-switch').checked;
      const githubAutoBackup = document.getElementById('github-auto-backup-switch').checked;
      let backupInterval = parseInt(document.getElementById('github-backup-interval').value);
      if (isNaN(backupInterval) || backupInterval < 1) backupInterval = 30;
      nextApiConfig.githubEnable = githubEnable;
      nextApiConfig.githubAutoBackup = githubAutoBackup;
      const githubProxyEnable = document.getElementById('github-proxy-switch').checked;
      const githubProxyUrl = document.getElementById('github-proxy-url').value.trim();

      nextApiConfig.githubProxyEnable = githubProxyEnable;
      nextApiConfig.githubProxyUrl = githubProxyUrl;

      saveLegacySetting('github-proxy-enabled', githubProxyEnable);
      saveLegacySetting('github-proxy-url', githubProxyUrl);
      nextApiConfig.githubUsername = document.getElementById('github-username').value.trim();
      nextApiConfig.githubRepo = document.getElementById('github-repo').value.trim();
      nextApiConfig.githubToken = document.getElementById('github-token').value.trim();
      nextApiConfig.githubFilename = document.getElementById('github-filename').value.trim() || 'ephone_backup.json';
      saveLegacySetting('github-username', nextApiConfig.githubUsername);
      saveLegacySetting('github-repo', nextApiConfig.githubRepo);
      saveLegacySetting('github-token', nextApiConfig.githubToken);
      saveLegacySetting('github-filename', nextApiConfig.githubFilename);
      nextApiConfig.novelaiApiKey = document.getElementById('novelai-api-key').value.trim();
      nextApiConfig.novelaiModel = document.getElementById('novelai-model').value;
      nextApiConfig.novelaiEnabled = document.getElementById('novelai-switch').checked;
      nextApiConfig.novelaiSettings = { ...getNovelAISettings(), ...window.NovelAISettings.read() };
      if (nextApiConfig.novelaiEnabled) {
        window.NovelAIConnection.resolve(nextApiConfig.novelaiSettings);
        if (!nextApiConfig.novelaiModel.trim()) throw new Error('请选择或填写NovelAI生图模型。');
      }
      const video = window.VideoGenerationUI?.pendingConfig();
      if (video) {
        saveStage = '视频生成设置';
        nextApiConfig.videoGeneration = window.VideoGeneration.storedConfig(video);
      }
      // 保存备份间隔
      nextApiConfig.githubBackupInterval = backupInterval;
      // 保存开关状态到 localStorage
      saveLegacySetting('github-enabled', githubEnable);
      saveLegacySetting('github-auto-backup', githubAutoBackup);
      saveLegacySetting('github-backup-interval', backupInterval);

      if (window.vectorMemoryManager) {
        if (!await window.vectorMemoryManager.saveApiConfiguration(nextApiConfig)) return;
      } else {
        await (window.saveSettingsRecord ? window.saveSettingsRecord(db.apiConfig, nextApiConfig) : db.apiConfig.put(nextApiConfig));
        Object.assign(state.apiConfig, nextApiConfig);
      }
      apiConfigSaved = true;
      if (video) window.VideoGeneration.useSaved(video)?.catch(() => {});
      flushLegacySettings();

      saveStage = '后台与全局设置';
      const nextGlobalSettings = { ...state.globalSettings };
      if (window.PromptMacroSettings) nextGlobalSettings.promptMacros = window.PromptMacroSettings.read();
      const routeObservationSwitch = document.getElementById('model-route-enabled');
      if (routeObservationSwitch) nextGlobalSettings.modelRouteObservation = routeObservationSwitch.checked;
      const randomHeadSwitch = document.getElementById('gemini-auto-random-head');
      if (randomHeadSwitch) nextGlobalSettings.geminiAutoRandomHead = randomHeadSwitch.checked;
      const promptCacheSwitch = document.getElementById('model-prompt-cache');
      if (promptCacheSwitch) nextGlobalSettings.modelPromptCache = promptCacheSwitch.checked;
      const backgroundSwitch = document.getElementById('background-activity-switch');
      const intervalInput = document.getElementById('background-interval-input');
      const cooldownInput = document.getElementById('block-cooldown-input');

      nextGlobalSettings.enableBackgroundActivity = backgroundSwitch.checked;
      nextGlobalSettings.backgroundQzoneOnly = document.getElementById('background-qzone-only-switch').checked;
      nextGlobalSettings.backgroundActivityInterval = parseInt(intervalInput.value) || 60;
      nextGlobalSettings.blockCooldownHours = parseFloat(cooldownInput.value) || 1;
      nextGlobalSettings.enableAiDrawing = document.getElementById('enable-ai-drawing-switch').checked;

      // 保存悬浮球开关
      const floatingBallSwitch = document.getElementById('floating-ball-switch');
      const oldFloatingBallEnabled = nextGlobalSettings.floatingBallEnabled;
      if (floatingBallSwitch) {
        nextGlobalSettings.floatingBallEnabled = floatingBallSwitch.checked;
      }

      // 新增：保存心声和动态功能开关
      const previousThoughtsUIEnabled = nextGlobalSettings.customThoughtsUIEnabled;
      const previousThoughtsHTML = nextGlobalSettings.customThoughtsHTML;
      const previousThoughtsCSS = nextGlobalSettings.customThoughtsCSS;
      nextGlobalSettings.enableThoughts = document.getElementById('global-enable-thoughts-switch').checked;
      nextGlobalSettings.enableOnlineOnlyRestriction = document.getElementById('global-online-only-restriction-switch').checked;
      nextGlobalSettings.customThoughtsUIEnabled = document.getElementById('custom-thoughts-ui-switch').checked;
      nextGlobalSettings.customThoughtsHTML = document.getElementById('custom-thoughts-html-textarea').value;
      nextGlobalSettings.customThoughtsCSS = document.getElementById('custom-thoughts-css-textarea').value;
      window.PromptEntryManager?.syncAll();
      nextGlobalSettings.customThoughtsPromptEnabled = document.getElementById('custom-thoughts-prompt-switch').checked;
      nextGlobalSettings.customThoughtsPrompt = document.getElementById('custom-thoughts-prompt-textarea').value;
      nextGlobalSettings.customSummaryPromptEnabled = document.getElementById('custom-summary-prompt-switch').checked;
      nextGlobalSettings.customSummaryPrompt = document.getElementById('custom-summary-prompt-textarea').value;
      nextGlobalSettings.customChatPromptEnabled = document.getElementById('custom-chat-prompt-switch').checked;
      nextGlobalSettings.customChatPromptSingle = document.getElementById('custom-chat-prompt-single-textarea').value;
      nextGlobalSettings.customChatPromptGroup = document.getElementById('custom-chat-prompt-group-textarea').value;
      nextGlobalSettings.customChatPromptOffline = document.getElementById('custom-chat-prompt-offline-textarea').value;
      nextGlobalSettings.customChatPromptGroupOffline = document.getElementById('custom-chat-prompt-group-offline-textarea').value;
      if (window.PromptEntryManager) {
        nextGlobalSettings.customPromptCollections = window.PromptEntryManager.exportState();
      }
      nextGlobalSettings.enableQzoneActions = document.getElementById('global-enable-qzone-actions-switch').checked;
      nextGlobalSettings.enableViewMyPhone = document.getElementById('global-enable-view-myphone-switch').checked;
      nextGlobalSettings.enableCrossChat = document.getElementById('global-enable-cross-chat-switch').checked;
      nextGlobalSettings.promptClearMemoryOnChatClear = document.getElementById('global-prompt-clear-memory-switch').checked;
      
      // 新增：保存后台查看用户手机设置
      nextGlobalSettings.enableViewMyPhoneInBackground = document.getElementById('global-enable-view-myphone-bg-switch').checked;
      const viewMyPhoneChanceInput = document.getElementById('global-view-myphone-chance-input');
      nextGlobalSettings.viewMyPhoneChance = viewMyPhoneChanceInput.value.trim() === '' ? null : parseInt(viewMyPhoneChanceInput.value);

      nextGlobalSettings.chatRenderWindow = parseInt(document.getElementById('chat-render-window-input').value) || 50;
      nextGlobalSettings.chatListRenderWindow = parseInt(document.getElementById('chat-list-render-window-input').value) || 30;
      const apiTemperature = document.getElementById('api-temperature-input').valueAsNumber;
      if (Number.isFinite(apiTemperature)) nextGlobalSettings.apiTemperature = apiTemperature;
      nextGlobalSettings.apiTemperatureEnabled = document.getElementById('api-temperature-enabled').checked;
      nextGlobalSettings.apiTopP = parseFloat(document.getElementById('api-top-p-input').value);
      nextGlobalSettings.apiMaxTokens = parseInt(document.getElementById('api-max-tokens-input').value) || 0;
      nextGlobalSettings.apiPresencePenalty = parseFloat(document.getElementById('api-presence-penalty-input').value);
      nextGlobalSettings.apiFrequencyPenalty = parseFloat(document.getElementById('api-frequency-penalty-input').value);

      // 新增：保存 API 参数独立开关
      const topPEnabledCheckbox = document.getElementById('api-top-p-enabled');
      const maxTokensEnabledCheckbox = document.getElementById('api-max-tokens-enabled');
      const presenceEnabledCheckbox = document.getElementById('api-presence-penalty-enabled');
      const frequencyEnabledCheckbox = document.getElementById('api-frequency-penalty-enabled');

      if (topPEnabledCheckbox) nextGlobalSettings.apiTopPEnabled = topPEnabledCheckbox.checked;
      if (maxTokensEnabledCheckbox) nextGlobalSettings.apiMaxTokensEnabled = maxTokensEnabledCheckbox.checked;
      if (presenceEnabledCheckbox) nextGlobalSettings.apiPresencePenaltyEnabled = presenceEnabledCheckbox.checked;
      if (frequencyEnabledCheckbox) nextGlobalSettings.apiFrequencyPenaltyEnabled = frequencyEnabledCheckbox.checked;
      
      // 方案4：保存API历史记录开关状态
      const apiHistorySwitch = document.getElementById('enable-api-history-switch');
      if (apiHistorySwitch) {
        nextGlobalSettings.enableApiHistory = apiHistorySwitch.checked;
      }
      
      // 保存安全渲染模式
      const safeRenderSwitch = document.getElementById('safe-render-mode-switch');
      const oldSafeRenderMode = nextGlobalSettings.safeRenderMode;
      if (safeRenderSwitch) {
        nextGlobalSettings.safeRenderMode = safeRenderSwitch.checked;
      }
      
      const apiStreamSwitch = document.getElementById('enable-api-stream-switch');
      if (apiStreamSwitch) {
        nextGlobalSettings.enableApiStream = apiStreamSwitch.checked;
      }
      
      await (window.saveSettingsRecord ? window.saveSettingsRecord(db.globalSettings, nextGlobalSettings) : db.globalSettings.put(nextGlobalSettings));
      Object.assign(state.globalSettings, nextGlobalSettings);
      window.PromptMacroSettings?.renderObservations();
      if (floatingBallSwitch && oldFloatingBallEnabled !== nextGlobalSettings.floatingBallEnabled && typeof toggleFloatingBall === 'function') {
        applySavedSetting('悬浮球设置', () => toggleFloatingBall(nextGlobalSettings.floatingBallEnabled));
      }
      if (
        previousThoughtsUIEnabled !== nextGlobalSettings.customThoughtsUIEnabled
        || previousThoughtsHTML !== nextGlobalSettings.customThoughtsHTML
        || previousThoughtsCSS !== nextGlobalSettings.customThoughtsCSS
      ) {
        applySavedSetting('心声界面设置', () => window.invalidateCustomThoughtsUI?.(true));
      }

      // 如果安全渲染模式发生变化，提醒用户刷新页面
      if (safeRenderSwitch && oldSafeRenderMode !== safeRenderSwitch.checked) {
        setTimeout(() => {
          if (confirm('安全渲染模式已' + (safeRenderSwitch.checked ? '开启' : '关闭') + '，需要刷新页面才能生效。是否立即刷新？')) {
            location.reload();
          }
        }, 100);
      }

      applySavedSetting('后台活动', () => {
        stopBackgroundSimulation();
        if (nextGlobalSettings.enableBackgroundActivity) {
          startBackgroundSimulation();
          console.log(`后台活动模拟已启动，间隔: ${nextGlobalSettings.backgroundActivityInterval}秒`);
        } else {
          console.log('后台活动模拟已停止。');
        }
      });

      applySavedSetting('自动备份计时器', () => {
        if (githubEnable && githubAutoBackup) {
          startAutoBackupTimer(backupInterval);
        } else {
          stopAutoBackupTimer();
        }
      });

      saveStage = '图像生成设置';
      // 保存NovelAI配置到localStorage
      const novelaiEnabled = document.getElementById('novelai-switch').checked;
      const novelaiModel = document.getElementById('novelai-model').value;
      const novelaiApiKey = document.getElementById('novelai-api-key').value.trim();
      saveLegacySetting('novelai-enabled', novelaiEnabled);
      saveLegacySetting('novelai-model', novelaiModel);
      saveLegacySetting('novelai-api-key', novelaiApiKey);
      saveLegacySetting('novelai-settings', JSON.stringify(nextApiConfig.novelaiSettings));
      flushLegacySettings();

      // 保存Google Imagen配置到localStorage
      try {
        saveGoogleImagenSettings();
      } catch (error) {
        console.error('保存 Google Imagen 设置失败:', error);
        legacySettingsErrors.push({ key: 'Google Imagen', error });
      }

      // 保存 GPT 生图配置到 localStorage
      try {
        saveOpenAIImageSettings();
      } catch (error) {
        console.error('保存 GPT 生图设置失败:', error);
        legacySettingsErrors.push({ key: 'GPT 生图', error });
      }

      if (legacySettingsErrors.length) {
        const firstFailure = legacySettingsErrors[0];
        saveFeedbackTitle = '部分设置未保存';
        saveFeedbackMessage = `API 配置和全局设置已保存，但本地附带设置有 ${legacySettingsErrors.length} 项未保存。\n首项：${firstFailure.key}，${describeSaveError(firstFailure.error)}`;
      } else {
        allSettingsSaved = true;
        saveFeedbackTitle = '保存成功';
        saveFeedbackMessage = '所有 API 与后台设置已保存。';
      }
      } catch (error) {
        console.error(`保存 ${saveStage} 失败:`, error);
        saveFeedbackTitle = apiConfigSaved ? '部分设置未保存' : 'API 配置未保存';
        saveFeedbackMessage = `${apiConfigSaved ? 'API 配置已保存，但' : ''}${saveStage}保存失败。\n${describeSaveError(error)}`
          + (legacySettingsErrors.length ? `\n另有 ${legacySettingsErrors.length} 项本地附带设置未保存。` : '');
      } finally {
        saveApiSettingsButton.dataset.saving = 'false';
        saveApiSettingsButton.classList.remove('is-saving');
        saveApiSettingsButton.removeAttribute('aria-disabled');
        saveApiSettingsButton.textContent = originalSaveText;
      }
      await showCustomAlert(saveFeedbackTitle, escapeModalText(saveFeedbackMessage));
      if (allSettingsSaved) {
        const apiSettingsScreen = document.getElementById('api-settings-screen');
        apiSettingsScreen?.dispatchEvent(new CustomEvent('api-settings-save-success'));
      }
    });



    const ApiKeyInput = document.getElementById('api-key')
    ApiKeyInput.addEventListener('focus', (e) => {
      e.target.setAttribute('type', 'text')
    })
    ApiKeyInput.addEventListener('blur', (e) => {
      e.target.setAttribute('type', 'password')
    })





    async function fetchModels(urlInputId, keyInputId, selectId) {
      const url = document.getElementById(urlInputId).value.trim();
      const key = document.getElementById(keyInputId).value.trim();
      if (!url || !key) return alert('请先填写对应的反代地址和密钥');

      try {
        let isGemini = url === GEMINI_API_URL;
        const cacheEnabled = document.getElementById('model-prompt-cache')?.checked ?? false;
        const claudeModels = window.ModelPromptCache?.modelsRequest(url, key, cacheEnabled);
        const fetchOptions = isGemini ? {
          method: 'GET',
          mode: 'cors',
          cache: 'no-cache',
          credentials: 'omit'
        } : {
          method: 'GET',
          mode: 'cors',
          cache: 'no-cache',
          credentials: 'omit',
          headers: claudeModels?.headers || {
            'Authorization': `Bearer ${key}`,
            'Content-Type': 'application/json'
          }
        };

        const response = await fetch(
          isGemini ? `${GEMINI_API_URL}?key=${getRandomValue(key)}` : claudeModels?.url || `${url}/v1/models`,
          { ...fetchOptions, apiTrace: globalThis.ApiCallInspector?.step(null, '读取可用模型', {
            path: '模型设置', trigger: '点获取模型',
            target: { name: ({ 'proxy-url': '主模型', 'secondary-proxy-url': '辅助模型', 'background-proxy-url': '后台模型',
              'vision-proxy-url': '识图模型', 'couplespace-proxy-url': '情侣空间模型' })[urlInputId], type: '模型设置项' }
          }) }
        );

        if (!response.ok) {
          const errorText = await response.text();
          throw new Error(`无法获取模型列表 (${response.status}): ${errorText}`);
        }

        const data = await response.json();
        let models = isGemini ? data.models.map(model => ({
          id: model.name.split('/')[1] || model.name
        })) : data.data;

        if (!models || models.length === 0) {
          throw new Error('返回的模型列表为空');
        }

        const modelSelect = document.getElementById(selectId);
        modelSelect.innerHTML = '';

        const configKey = {
          'model-select': 'model',
          'secondary-model-select': 'secondaryModel',
          'background-model-select': 'backgroundModel',
          'vision-model-select': 'visionModel',
          'couplespace-model-select': 'couplespaceModel'
        }[selectId];
        const savedModel = document.getElementById(selectId.replace('-select', '-input')).value.trim()
          || state.apiConfig[configKey];

        models.forEach(model => {
          const option = document.createElement('option');
          option.value = model.id;
          option.textContent = model.id;
          if (model.id === savedModel) option.selected = true;
          modelSelect.appendChild(option);
        });
        alert('模型列表已更新');
      } catch (error) {
        console.error('拉取模型失败:', error);
        alert(`拉取模型失败: ${error.message}`);
      }
    }


    document.getElementById('fetch-models-btn').addEventListener('click', () => {
      fetchModels('proxy-url', 'api-key', 'model-select');
    });


    document.getElementById('fetch-secondary-models-btn').addEventListener('click', () => {
      fetchModels('secondary-proxy-url', 'secondary-api-key', 'secondary-model-select');
    });

    {
      const dialog = document.getElementById('api-model-test-dialog');
      const form = document.getElementById('api-model-test-form');
      const fields = document.getElementById('api-model-test-fields');
      const target = document.getElementById('api-model-test-target');
      const message = document.getElementById('api-model-test-message');
      const acknowledgment = document.getElementById('api-model-test-ack');
      const status = document.getElementById('api-model-test-status');
      const output = document.getElementById('api-model-test-output');
      const closeButton = document.getElementById('api-model-test-close');
      const sendButton = document.getElementById('api-model-test-send');
      let currentTest;

      function updateTestSendButton() {
        sendButton.disabled = !acknowledgment.checked || !message.value.trim();
      }

      document.querySelectorAll('[data-api-model-test]').forEach(button => {
        button.addEventListener('click', () => {
          const secondary = button.dataset.apiModelTest === 'secondary';
          const prefix = secondary ? 'secondary-' : '';
          const read = name => document.getElementById(prefix + name).value.trim();
          const address = read('proxy-url');
          const apiKey = read('api-key');
          const model = read('model-input') || read('model-select');
          const missing = [[address, '服务地址'], [apiKey, '密钥'], [model, '模型']]
            .filter(([value]) => !value).map(([, label]) => label);
          let problem = missing.length ? `请先填写或选择${missing.join('、')}。` : '';
          let url;
          if (!problem) {
            try {
              url = new URL(address);
              if (!['https:', 'http:'].includes(url.protocol) || url.username || url.password) {
                throw new Error();
              }
            } catch (_) {
              problem = '请输入以 https:// 或 http:// 开头的服务地址，并把密钥填在密钥栏。';
            }
          }

          currentTest?.controller?.abort();
          currentTest = problem ? null : { url, apiKey, model };
          target.textContent = [secondary ? '副 API' : '主 API', model].filter(Boolean).join(' · ');
          form.reset();
          message.value = '请用一句话介绍你能帮我做什么。';
          fields.hidden = sendButton.hidden = Boolean(problem);
          closeButton.textContent = problem ? '关闭' : '取消';
          status.textContent = problem;
          output.textContent = '';
          updateTestSendButton();
          dialog.showModal();
          dialog.scrollTop = 0;
        });
      });

      form.addEventListener('input', updateTestSendButton);
      closeButton.addEventListener('click', () => dialog.close());
      dialog.addEventListener('close', () => {
        if (dialog.open) return;
        currentTest?.controller?.abort();
        currentTest = null;
      });

      form.addEventListener('submit', async event => {
        event.preventDefault();
        const test = currentTest;
        if (!dialog.open || !test || test.controller || sendButton.disabled) return;

        const { url, apiKey, model } = test;
        const prompt = message.value;
        const controller = new AbortController();
        test.controller = controller;
        const timeout = setTimeout(() => controller.abort(), 60000);
        fields.hidden = sendButton.hidden = true;
        closeButton.textContent = '关闭';
        closeButton.focus();
        status.textContent = '正在等待模型回复…';

        const gemini = url.href.replace(/\/$/, '') === GEMINI_API_URL;
        const key = gemini ? getRandomValue(apiKey) : apiKey;
        try {
          let headers = { 'Content-Type': 'application/json' };
          let targetUrl = url;
          let nativeClaude = false;
          let body;
          if (gemini) {
            const modelName = encodeURIComponent(model.replace(/^models\//, ''));
            url.pathname = `${url.pathname.replace(/\/$/, '')}/${modelName}:generateContent`;
            url.searchParams.set('key', key);
            body = { contents: [{ role: 'user', parts: [{ text: prompt }] }] };
          } else if (window.ModelPromptCache) {
            const useCache = document.getElementById('model-prompt-cache')?.checked ?? false;
            const request = window.ModelPromptCache.request(url.href, key, { model, messages: [{ role: 'user', content: prompt }], stream: false }, { useCache });
            targetUrl = request.url;
            headers = request.headers;
            body = request.body;
            nativeClaude = request.native;
          } else {
            const path = url.pathname.replace(/\/+$/, '');
            if (!path.endsWith('/chat/completions')) {
              url.pathname = `${path}${path.endsWith('/v1') ? '' : '/v1'}/chat/completions`;
            } else {
              url.pathname = path;
            }
            headers.Authorization = `Bearer ${key}`;
            body = { model, messages: [{ role: 'user', content: prompt }], stream: false };
          }

          const response = await fetch(targetUrl instanceof URL ? targetUrl.href : targetUrl, {
            method: 'POST', headers, body: JSON.stringify(body), signal: controller.signal,
            credentials: 'omit', skipApiHistory: true, ...(nativeClaude ? { redirect: 'error' } : {})
          });
          if (!response.ok) throw await getChatApiHttpError(response);
          const data = await response.json().catch(() => {
            throw new Error('服务商返回的内容不是可读取的模型回复，请检查服务地址。');
          });
          if (data?.error) throw new Error(getModelApiErrorDetail(data).message || '服务商返回了错误。');

          const candidate = data?.candidates?.[0];
          const reply = data?.choices?.[0]?.message;
          const text = gemini
            ? getStreamDeltaText({ content: candidate?.content?.parts?.filter(part => !part?.thought) })
            : getStreamDeltaText(reply) || reply?.refusal || getStreamDeltaText({ content: data?.content?.filter?.(part => part?.type === 'text') });
          if (typeof text !== 'string' || !text.trim()) {
            const reason = data?.promptFeedback?.blockReason || candidate?.finishReason || data?.choices?.[0]?.finish_reason;
            throw new Error(reason ? `模型没有返回文字（${reason}）。` : '模型没有返回可显示的文字。');
          }
          if (!dialog.open || currentTest !== test) return;
          status.textContent = '测试成功';
          output.textContent = text;
        } catch (error) {
          if (!dialog.open || currentTest !== test) return;
          status.textContent = '测试失败';
          if (controller.signal.aborted) {
            output.textContent = '等待回复超时，服务商可能已收到本次请求。';
          } else if (error instanceof TypeError) {
            output.textContent = '浏览器未能连接到接口。请检查服务地址、网络，或确认服务商允许从网页调用。';
          } else {
            const reason = error.message || '没有收到具体的失败原因。';
            output.textContent = key ? reason.replaceAll(key, '［密钥已隐藏］').replaceAll(encodeURIComponent(key), '［密钥已隐藏］') : reason;
          }
        } finally {
          clearTimeout(timeout);
        }
      });
    }

    document.getElementById('fetch-background-models-btn').addEventListener('click', () => {
      fetchModels('background-proxy-url', 'background-api-key', 'background-model-select');
    });

    document.getElementById('fetch-vision-models-btn').addEventListener('click', () => {
      fetchModels('vision-proxy-url', 'vision-api-key', 'vision-model-select');
    });
    
    document.getElementById('fetch-couplespace-models-btn').addEventListener('click', () => {
      fetchModels('couplespace-proxy-url', 'couplespace-api-key', 'couplespace-model-select');
    });

    // 监听主模型下拉框变化，自动填入手写框
    document.getElementById('model-select').addEventListener('change', (e) => {
      const selectedModel = e.target.value;
      if (selectedModel) {
        document.getElementById('model-input').value = selectedModel;
      }
    });

    // 监听副模型下拉框变化，自动填入手写框
    document.getElementById('secondary-model-select').addEventListener('change', (e) => {
      const selectedModel = e.target.value;
      if (selectedModel) {
        document.getElementById('secondary-model-input').value = selectedModel;
      }
    });

    // 监听后台模型下拉框变化，自动填入手写框
    document.getElementById('background-model-select').addEventListener('change', (e) => {
      const selectedModel = e.target.value;
      if (selectedModel) {
        document.getElementById('background-model-input').value = selectedModel;
      }
    });

    // 监听识图模型下拉框变化，自动填入手写框
    document.getElementById('vision-model-select').addEventListener('change', (e) => {
      const selectedModel = e.target.value;
      if (selectedModel) {
        document.getElementById('vision-model-input').value = selectedModel;
      }
    });

    // 监听情侣空间模型下拉框变化，自动填入手写框
    document.getElementById('couplespace-model-select').addEventListener('change', (e) => {
      const selectedModel = e.target.value;
      if (selectedModel) {
        document.getElementById('couplespace-model-input').value = selectedModel;
      }
    });

    window.initModelSearchSelects();

    window.EPhoneConsole?.initUI();

    document.getElementById('add-world-book-btn').addEventListener('click', async () => {
      const name = await showCustomPrompt('创建世界书', '请输入书名');
      if (name && name.trim()) {
        const createdAt = Date.now();
        const newBook = {
          id: 'wb_' + createdAt,
          createdAt,
          name: name.trim(),
          content: '',
          isGlobal: false,
          injectPosition: 'before' // 默认为前
        };
        await db.worldBooks.add(newBook);
        state.worldBooks.push(newBook);
        openWorldBookEditor(newBook.id);
      }
    });

    let savingWorldBook = false;
    document.getElementById('save-world-book-btn').addEventListener('click', async () => {
      const bookId = window.editingWorldBookId;
      if (savingWorldBook || bookId == null) return;

      const newName = document.getElementById('world-book-name-input').value.trim();
      if (!newName) {
        alert('书名不能为空！');
        return;
      }
      const categoryId = document.getElementById('world-book-category-select').value;

      // 保存全局开关状态
      const isGlobal = document.getElementById('world-book-global-switch').checked;

      // 保存注入位置（无论是否全局都保存）
      const injectPosition = document.getElementById('world-book-inject-position-select').value;

      const entriesContainer = document.getElementById('world-book-entries-container');
      const entryBlocks = entriesContainer.querySelectorAll('.message-editor-block');
      const newEntries = [];

      entryBlocks.forEach(block => {
        const keysInput = block.querySelector('.entry-keys-input').value.trim();
        const content = block.querySelector('.entry-content-textarea').value.trim();
        const isEnabled = block.querySelector('.entry-enabled-switch').checked;
        if (content) {
          newEntries.push({
            ...(window.CharacterNetwork ? { relationshipEntryId: block.dataset.relationshipEntryId || window.CharacterNetwork.newId() } : {}),
            comment: block.querySelector('.entry-comment-input').value.trim(),
            keys: keysInput ? keysInput.split(',').map(k => k.trim()).filter(k => k) : [],
            content: content,
            enabled: isEnabled
          });
        }
      });
      const changes = {
        name: newName,
        categoryId: categoryId ? Number(categoryId) : null,
        isGlobal,
        injectPosition,
        content: newEntries,
        updatedAt: Date.now()
      };
      savingWorldBook = true;
      try {
        const saved = await db.transaction('rw', db.worldBooks, async () => {
          const stored = await db.worldBooks.get(bookId);
          if (!stored) return false;
          await db.worldBooks.put({ ...stored, ...changes });
          return true;
        });
        if (!saved) {
          await showCustomAlert('保存失败', '这本世界书已被删除。');
          return;
        }
      } catch (error) {
        console.error('保存世界书失败', error);
        await showCustomAlert('保存失败', '世界书未能保存，请重试。');
        return;
      } finally {
        savingWorldBook = false;
      }
      const book = state.worldBooks.find(wb => wb.id === bookId);
      if (book) Object.assign(book, changes);
      if (window.editingWorldBookId !== bookId ||
          !document.getElementById('world-book-editor-screen').classList.contains('active')) return;
      document.getElementById('world-book-editor-title').textContent = newName;
      window.editingWorldBookId = null;


      showScreen('world-book-screen');
    });

    document.getElementById('chat-messages').addEventListener('click', async (e) => {
      // 【双语模式】点击消息气泡切换翻译
      let bubble = e.target.closest('.message-bubble');
      if (bubble && bubble.dataset.originalContent && state.activeChatId) {
        const chat = state.chats[state.activeChatId];
        if (chat && chat.settings.enableBilingualMode) {
          // 检查是否是语音消息
          const isVoiceMessage = bubble.classList.contains('is-voice-message');
          
          if (isVoiceMessage) {
            // 语音消息：点击 voice-transcript 区域或整个气泡都可以切换翻译
            // 但排除点击播放按钮（voice-message-body 内的波形区域）
            if (!e.target.closest('.voice-waveform, .loading-spinner')) {
              toggleBilingualTranslation(bubble, chat);
              return;
            }
          } else {
            // 文本消息：排除点击图片、按钮等特殊元素
            if (!e.target.closest('img, button, a')) {
              toggleBilingualTranslation(bubble, chat);
              return;
            }
          }
        }
      }
      
      if (e.target.tagName === 'IMG') {
        // 检查是否是聊天里的图片类名
        if (e.target.classList.contains('chat-image') ||

          e.target.classList.contains('realimag-image') ||
          e.target.classList.contains('naiimag-image')) {

          e.stopPropagation(); // 阻止气泡被选中等其他事件

          // --- 核心修复逻辑：检测连击 ---

          // 如果这是一个快速的第二次或第三次点击 (detail > 1)，
          // 说明用户可能在尝试三击下载，或者是双击。
          // 此时我们要取消掉还没执行的“放大”操作，并不做任何放大处理。
          if (e.detail > 1) {
            if (window.simpleZoomTimer) {
              clearTimeout(window.simpleZoomTimer);
              window.simpleZoomTimer = null;
            }
            return; // 直接退出，把舞台留给三击下载逻辑
          }

          // 如果是第一次点击，我们不要立刻放大，而是等 250ms
          // 如果 250ms 内没有第二次点击，才执行放大。
          window.simpleZoomTimer = setTimeout(() => {
            openSimpleImageZoom(e.target.src);
            window.simpleZoomTimer = null;
          }, 250); // 250毫秒延迟，既不影响体感，又能避开连击

          return;
        }
      }

      // 1. 修复下载按钮 (带转圈动画)
      const downloadBtn = e.target.closest('.nai-save-local-btn');
      if (downloadBtn) {
        e.stopPropagation();

        // --- 新增：让它转起来 ---
        downloadBtn.classList.add('loading'); // 添加转圈样式
        downloadBtn.disabled = true;          // 防止连点

        const bubble = downloadBtn.closest('.message-bubble');
        const img = bubble ? bubble.querySelector('img.chat-image, img.realimag-image, img.naiimag-image') : null;

        if (img && img.src) {
          addVisualFeedback(img);
          const filename = generateFilename(img);
          downloadImage(img.src, filename);
        }

        // --- 新增：转一会儿后停止 (800毫秒后恢复) ---
        // 因为下载是浏览器接管的，JS无法知道确切结束时间，给个视觉反馈时间即可
        setTimeout(() => {
          downloadBtn.classList.remove('loading');
          downloadBtn.disabled = false;
        }, 800);

        return;
      }
      // --- 修复上传图床按钮 (原本漏掉了这个监听) ---
      const naiUploadBtn = e.target.closest('.nai-upload-imgbb-btn');
      if (naiUploadBtn) {
        e.stopPropagation();
        const bubble = e.target.closest('.message-bubble');
        if (bubble) {
          const timestamp = parseInt(bubble.dataset.timestamp);
          if (!isNaN(timestamp)) {
            // 调用已有的 NAI 上传处理函数
            await handleSilentUploadNaiImage(timestamp, naiUploadBtn);
          }
        }
        return;
      }
      const regenBtn = e.target.closest('.nai-regenerate-btn');
      if (regenBtn) {
        e.stopPropagation();
        const bubble = e.target.closest('.message-bubble');
        if (bubble) {
          const timestamp = parseInt(bubble.dataset.timestamp);
          if (!isNaN(timestamp)) {
            await handleRegenerateNaiImage(timestamp, regenBtn);
          }
        }
        return;
      }
      const userUploadBtn = e.target.closest('.user-upload-imgbb-btn');
      if (userUploadBtn) {
        e.stopPropagation();
        const bubble = e.target.closest('.message-bubble');
        if (bubble) {
          const timestamp = parseInt(bubble.dataset.timestamp);
          if (!isNaN(timestamp)) {
            await handleSilentUploadUserImage(timestamp, userUploadBtn);
          }
        }
        return;
      }
      const voiceBody = e.target.closest('.voice-message-body[data-text]');
      if (voiceBody) {

        const chat = state.chats[state.activeChatId];
        if (!chat) return;

        // 先显示/隐藏文字（所有语音消息都支持）
        toggleVoiceTranscript(voiceBody);

        // 检查是否有真实音频数据
        if (voiceBody.dataset.audio) {
          // 播放真实录音
          playRealAudio(voiceBody);
          return;
        }

        // 否则使用原有的TTS逻辑


        const bubble = voiceBody.closest('.message-bubble');
        const transcriptEl = bubble ? bubble.querySelector('.voice-transcript') : null;


        if ((voiceBody.dataset.voiceId || ['elevenlabs', 'fish'].includes(voiceBody.dataset.ttsProvider)) && transcriptEl && transcriptEl.style.display === 'block') {


          if (chat.isGroup) {
            console.log("这是一条群聊语音消息，已禁止发起TTS请求。");
            return;
          }
          if (chat.settings.enableTts === false) {
            console.log(`“${chat.name}”的TTS功能已关闭，已禁止发起TTS请求。`);
            return;
          }


          playTtsAudio(voiceBody);
        }

        return;
      }

      const detailsBtn = e.target.closest('.waimai-details-btn');
      if (detailsBtn) {
        const bubble = detailsBtn.closest('.message-bubble');
        if (bubble) {
          const timestamp = parseInt(bubble.dataset.timestamp);
          if (!isNaN(timestamp)) {
            if (typeof showWaimaiDetails === 'function') {
              showWaimaiDetails(timestamp);
            }
            return;
          }
        }
      }



      const choiceBtn = e.target.closest('.waimai-user-actions button') || e.target.closest('.waimai-decline-btn') || e.target.closest('.waimai-pay-btn');
      if (choiceBtn) {
        const bubble = choiceBtn.closest('.message-bubble');
        if (bubble) {
          const timestamp = parseInt(bubble.dataset.timestamp);
          const choice = choiceBtn.dataset.choice || (choiceBtn.classList.contains('waimai-decline-btn') ? 'rejected' : (choiceBtn.classList.contains('waimai-pay-btn') ? 'paid' : null));
          if (!isNaN(timestamp) && choice) {
            if (typeof handleWaimaiResponse === 'function') {
               await handleWaimaiResponse(timestamp, choice);
            }
            return;
          }
        }
      }


      const deletedPostPlaceholder = e.target.closest('.post-deleted-placeholder');
      if (deletedPostPlaceholder) {
        const postId = parseInt(deletedPostPlaceholder.dataset.postId);
        if (!isNaN(postId)) {
          const post = await db.qzonePosts.get(postId);
          if (post) {
            let originalContent = '';
            const authorName = post.authorId === 'user' ? state.qzoneSettings.nickname : (state.chats[post.authorId]?.name || '未知作者');

            if (post.type === 'shuoshuo') {
              originalContent = post.content;
            } else {
              originalContent = post.publicText || '';
              if (post.imageUrl) originalContent += `\n[图片]`;
              if (post.hiddenContent) originalContent += `\n[文字图内容: ${post.hiddenContent}]`;
            }

            showCustomAlert(
              `来自 ${authorName} 的已删除动态`,
              originalContent.replace(/\n/g, '<br>')
            );
          } else {
            showCustomAlert('提示', '这条动态的原始数据已被彻底清除。');
          }
        }
        return;
      }

      const aiImage = e.target.closest('.ai-generated-image');
      if (aiImage) {
        const description = aiImage.dataset.description;
        if (description) showCustomAlert('照片描述', description);
        return;
      }

      const quoteBlock = e.target.closest('.quoted-message');
      if (quoteBlock && quoteBlock.dataset.originalTimestamp) {
        const originalTimestamp = parseInt(quoteBlock.dataset.originalTimestamp);
        if (!isNaN(originalTimestamp)) {
          scrollToOriginalMessage(originalTimestamp);
        }
      }

      const giftCard = e.target.closest('.gift-card');
      if (giftCard) {
        const bubble = giftCard.closest('.message-bubble');
        if (bubble) {
          showGiftReceipt(parseInt(bubble.dataset.timestamp));
        }
      }

      const packetCard = e.target.closest('.red-packet-card');
      if (packetCard) {
        const messageBubble = packetCard.closest('.message-bubble');
        if (messageBubble && messageBubble.dataset.timestamp) {
          const timestamp = parseInt(messageBubble.dataset.timestamp);
          handlePacketClick(timestamp);
        }
      }

      const pollCard = e.target.closest('.poll-card');
      if (pollCard) {
        const timestamp = parseInt(pollCard.dataset.pollTimestamp);
        if (isNaN(timestamp)) return;

        const optionItem = e.target.closest('.poll-option-item');
        if (optionItem && !pollCard.classList.contains('closed')) {
          handleUserVote(timestamp, optionItem.dataset.option);
          return;
        }

        const actionBtn = e.target.closest('.poll-action-btn');
        if (actionBtn) {
          if (pollCard.classList.contains('closed')) {
            showPollResults(timestamp);
          } else {
            endPoll(timestamp);
          }
          return;
        }

        if (pollCard.classList.contains('closed')) {
          showPollResults(timestamp);
        }
      }



      const placeholder = e.target.closest('.recalled-message-placeholder');
      if (placeholder) {
        const chat = state.chats[state.activeChatId];
        const wrapper = placeholder.closest('.message-wrapper');
        if (chat && wrapper) {
          const timestamp = parseInt(wrapper.dataset.timestamp);
          const recalledMsg = chat.history.find(m => m.timestamp === timestamp);

          if (recalledMsg && recalledMsg.recalledData) {
            let originalContentText = '';
            const recalled = recalledMsg.recalledData;

            if (recalled.originalType === 'text') {
              originalContentText = `原文: "${recalled.originalContent}"`;
            } else {
              originalContentText = `撤回了一条[${recalled.originalType}]类型的消息`;
            }
            showCustomAlert('已撤回的消息', originalContentText);
          }
        }
      }

      const linkCard = e.target.closest('.link-share-card');
      if (linkCard && linkCard.closest('.message-bubble.is-link-share')) {
        const timestamp = parseInt(linkCard.dataset.timestamp);
        openSharedHistoryViewer(timestamp);
      }

      bubble = e.target.closest('.message-bubble');
      if (bubble && bubble.classList.contains('ai') && bubble.classList.contains('is-transfer') && bubble.dataset.status === 'pending') {
        const timestamp = parseInt(bubble.dataset.timestamp);
        if (!isNaN(timestamp)) {
          showTransferActionModal(timestamp);
        }
      }

      // 1. 处理情侣空间邀请卡片点击
      const pendingInviteCard = e.target.closest('.couple-invite-card[data-pending-invite="true"]');
      if (pendingInviteCard) {
        const targetTimestamp = parseInt(pendingInviteCard.dataset.timestamp);
        const chat = state.chats[state.activeChatId];
        
        if (chat && targetTimestamp) {
          const originalMsg = chat.history.find(m => m.timestamp === targetTimestamp);
          if (originalMsg && originalMsg.status === 'pending') {
            const action = await showChoiceModal('处理情侣空间邀请', [
              { text: '接受', value: 'accept' },
              { text: '拒绝', value: 'reject' }
            ]);

            if (action) {
              originalMsg.status = action === 'accept' ? 'accepted' : 'rejected';
              
              // 构造用户发送的同意/拒绝消息卡片
              const responseMsg = {
                role: 'user',
                type: 'couple_invite_response',
                decision: action,
                timestamp: Date.now()
              };
              chat.history.push(responseMsg);
              
              const myNickname = chat.settings.myNickname || '我';
              const charName = chat.name || '';
              
              // 构造隐藏系统消息
              const sysMsg = {
                role: 'system',
                content: action === 'accept' 
                  ? `[系统提示："${myNickname}"同意了"${charName}"的情侣空间邀请，情侣空间已开启。]` 
                  : `[系统提示："${myNickname}"拒绝了"${charName}"的情侣空间邀请。]`,
                isHidden: true,
                timestamp: Date.now() + 1
              };
              chat.history.push(sysMsg);
              
              if (action === 'accept') {
                 if(typeof confirmCoupleSpace === 'function') confirmCoupleSpace(chat.id);
              }
              
              db.chats.put(chat);
              renderChatInterface(chat.id);
              triggerAiResponse({ chatId: chat.id, apiPath: '聊天 → 情侣空间邀请', apiAction: '回应邀请处理结果',
                apiTrigger: action === 'accept' ? '接受情侣空间邀请' : '拒绝情侣空间邀请', apiMessage: responseMsg });
            }
          }
        }
      }
    });


    const chatSettingsModal = document.getElementById('chat-settings-modal');
    const worldBookSelectBox = document.querySelector('.custom-multiselect .select-box');
    const worldBookCheckboxesContainer = document.getElementById('world-book-checkboxes-container');

    function updateWorldBookSelectionDisplay() {
      const checkedBoxes = worldBookCheckboxesContainer.querySelectorAll('input:checked');
      const displayText = document.querySelector('.selected-options-text');

      if (checkedBoxes.length === 0) {
        displayText.textContent = '-- 点击选择 --';
      } else if (checkedBoxes.length > 2) {
        displayText.textContent = `已选择 ${checkedBoxes.length} 本世界书`;
      } else {
        const displayItems = Array.from(checkedBoxes).map(cb => {
          return cb.parentElement.textContent.trim();
        });
        displayText.textContent = displayItems.join(', ');
      }
    }


    worldBookSelectBox.addEventListener('click', (e) => {
      e.stopPropagation();
      if (state.globalSettings.dropdownPopupMode) {
        showMultiselectPopup('关联世界书', worldBookCheckboxesContainer, updateWorldBookSelectionDisplay);
      } else {
        worldBookCheckboxesContainer.classList.toggle('visible');
        worldBookSelectBox.classList.toggle('expanded');
      }
    });
    document.getElementById('world-book-checkboxes-container').addEventListener('change', updateWorldBookSelectionDisplay);
    window.addEventListener('click', (e) => {
      if (!document.querySelector('.custom-multiselect').contains(e.target)) {
        worldBookCheckboxesContainer.classList.remove('visible');
        worldBookSelectBox.classList.remove('expanded');
      }
      const bilingualMultiselect = document.getElementById('bilingual-chars-multiselect');
      if (bilingualMultiselect && !bilingualMultiselect.contains(e.target)) {
        const container = document.getElementById('bilingual-chars-checkboxes-container');
        const box = bilingualMultiselect.querySelector('.select-box');
        if (container) container.classList.remove('visible');
        if (box) box.classList.remove('expanded');
      }
    });

    const characterCountryGroup = document.getElementById('character-country-group');
    const characterCountryPicker = document.getElementById('character-country-picker');
    const characterCountrySummary = characterCountryPicker.querySelector('summary');
    const characterCountrySearch = document.getElementById('character-country-search');
    const characterCountryOptions = document.getElementById('character-country-options');
    const characterCountryEmpty = document.getElementById('character-country-empty');
    const characterCountryCurrent = document.getElementById('character-country-current');
    const characterCurrencyRate = document.getElementById('character-currency-rate');
    const dynamicCurrencyGroup = document.getElementById('dynamic-currency-transfer-group');
    const dynamicCurrencySwitch = document.getElementById('dynamic-currency-transfer-switch');
    let selectedCharacterCountry = 'China';

    function selectCharacterCountry(country) {
      selectedCharacterCountry = Object.hasOwn(CURRENCY_MAP, country) ? country : 'China';
      const currency = CURRENCY_MAP[selectedCharacterCountry];
      characterCountryCurrent.textContent = `${currency.countryName} (${currency.symbol} ${currency.name})`;
      const rate = `1 ${currency.code} ${currency.code === 'CNY' ? '=' : '≈'} ${currency.rate} CNY`;
      characterCurrencyRate.textContent = `参考汇率（${CURRENCY_RATE_DATE}）：${rate}`;
      for (const option of characterCountryOptions.children) {
        option.setAttribute('aria-pressed', String(option.value === selectedCharacterCountry));
      }
    }

    for (const [country, currency] of Object.entries(CURRENCY_MAP)) {
      const option = document.createElement('button');
      option.type = 'button';
      option.value = country;
      option.textContent = `${currency.countryName} (${currency.symbol} ${currency.name} · ${currency.code})`;
      option.dataset.search = `${country} ${option.textContent}`.toLowerCase();
      option.addEventListener('click', () => {
        selectCharacterCountry(country);
        characterCountryPicker.open = false;
        characterCountrySummary.focus();
      });
      characterCountryOptions.appendChild(option);
    }

    function filterCharacterCountries() {
      const query = characterCountrySearch.value.trim().toLowerCase();
      let hasMatch = false;
      for (const option of characterCountryOptions.children) {
        option.hidden = !option.dataset.search.includes(query);
        if (!option.hidden) hasMatch = true;
      }
      characterCountryEmpty.hidden = hasMatch;
      characterCountryOptions.scrollTop = 0;
    }

    characterCountrySearch.addEventListener('input', filterCharacterCountries);
    characterCountryPicker.addEventListener('toggle', () => {
      if (characterCountryPicker.open) {
        characterCountrySearch.focus({ preventScroll: true });
      } else {
        characterCountrySearch.value = '';
        filterCharacterCountries();
      }
    });
    characterCountryPicker.addEventListener('keydown', event => {
      if (event.key !== 'Escape' || event.isComposing || !characterCountryPicker.open) return;
      event.preventDefault();
      characterCountryPicker.open = false;
      characterCountrySummary.focus();
    });
    document.addEventListener('click', event => {
      if (characterCountryPicker.open && !characterCountryPicker.contains(event.target)) {
        characterCountryPicker.open = false;
      }
    });

    const currencyConverter = document.getElementById('character-currency-converter');
    const openCurrencyConverter = document.getElementById('open-character-currency-converter');
    const closeCurrencyConverter = document.getElementById('close-character-currency-converter');
    const currencyAmountInput = document.getElementById('character-currency-amount');
    const currencyFromSelect = document.getElementById('character-currency-from');
    const currencyToSelect = document.getElementById('character-currency-to');
    const currencyResult = document.getElementById('character-currency-result');
    const conversionCurrencies = new Map(Object.values(CURRENCY_MAP).map(currency => [currency.code, currency]));
    const amountFormat = new Intl.NumberFormat('zh-CN', { maximumSignificantDigits: 12 });
    const scientificAmountFormat = new Intl.NumberFormat('zh-CN', { notation: 'scientific', maximumSignificantDigits: 12 });

    for (const { name, code } of conversionCurrencies.values()) {
      const option = new Option(`${code} ${name}`, code);
      currencyFromSelect.add(option);
      currencyToSelect.add(option.cloneNode(true));
    }

    function formatCurrencyAmount(amount) {
      const magnitude = Math.abs(amount);
      const useScientific = magnitude >= 1e15 || (magnitude > 0 && magnitude < 1e-8);
      return (useScientific ? scientificAmountFormat : amountFormat).format(amount);
    }

    function updateCurrencyConversion() {
      const amount = currencyAmountInput.valueAsNumber;
      if (!Number.isFinite(amount)) {
        currencyResult.value = currencyAmountInput.validity.badInput ? '请输入有效金额' : '—';
        return;
      }

      const from = conversionCurrencies.get(currencyFromSelect.value);
      const to = conversionCurrencies.get(currencyToSelect.value);
      const converted = amount * (from.rate / to.rate);
      if (!Number.isFinite(converted)) {
        currencyResult.value = '金额超出可换算范围';
        return;
      }

      const operator = from.code === to.code ? '=' : '≈';
      currencyResult.value = `${formatCurrencyAmount(amount)} ${from.code} ${operator} ${formatCurrencyAmount(converted)} ${to.code}`;
    }

    currencyAmountInput.addEventListener('input', updateCurrencyConversion);
    currencyFromSelect.addEventListener('change', updateCurrencyConversion);
    currencyToSelect.addEventListener('change', updateCurrencyConversion);

    openCurrencyConverter.addEventListener('click', () => currencyConverter.showModal());
    closeCurrencyConverter.addEventListener('click', () => currencyConverter.close());
    currencyConverter.addEventListener('click', event => {
      if (event.target === currencyConverter) currencyConverter.close();
    });
    currencyConverter.addEventListener('keydown', event => {
      if (event.key === 'Tab') currencyConverter.setAttribute('data-tab-navigation', '');
    });
    currencyConverter.addEventListener('pointerdown', () => currencyConverter.removeAttribute('data-tab-navigation'));
    currencyConverter.addEventListener('close', () => {
      currencyConverter.removeAttribute('data-tab-navigation');
      openCurrencyConverter.focus({ preventScroll: true });
    });

    const injectThoughtToggle = document.getElementById('inject-thought-toggle');
    const injectThoughtRounds = document.getElementById('inject-thought-rounds');
    function updateThoughtInjectionFields() {
      document.getElementById('inject-thought-rounds-row').hidden = !injectThoughtToggle.checked;
      injectThoughtRounds.disabled = !injectThoughtToggle.checked;
    }
    injectThoughtToggle.addEventListener('change', updateThoughtInjectionFields);
    document.getElementById('reset-inject-thought-rounds').addEventListener('click', () => {
      injectThoughtRounds.value = injectThoughtRounds.defaultValue;
    });

    const narratorModeToggle = document.getElementById('narrator-mode-toggle');
    const editNarratorPrompt = document.getElementById('edit-narrator-prompt-btn');
    const narratorPromptDialog = document.getElementById('narrator-prompt-dialog');
    const narratorPromptInput = document.getElementById('narrator-prompt-input');
    const narratorPromptStatus = document.getElementById('narrator-prompt-status');
    let defaultNarratorPrompt = '';
    let narratorPromptDraft = '';

    function showNarratorPrompt(value) {
      narratorPromptInput.value = value || defaultNarratorPrompt;
      narratorPromptInput.setSelectionRange(0, 0);
      narratorPromptInput.scrollTop = 0;
    }

    function updateNarratorPromptEntry() {
      editNarratorPrompt.hidden = !narratorModeToggle.checked;
      narratorPromptStatus.textContent = narratorPromptDraft ? '自定义' : '默认';
    }

    narratorModeToggle.addEventListener('change', updateNarratorPromptEntry);
    editNarratorPrompt.addEventListener('click', () => {
      showNarratorPrompt(narratorPromptDraft);
      narratorPromptDialog.showModal();
    });
    narratorPromptDialog.querySelector('form').addEventListener('submit', event => {
      if (event.submitter?.value !== 'apply') return;
      const prompt = narratorPromptInput.value.trim();
      narratorPromptDraft = prompt === defaultNarratorPrompt ? '' : prompt;
      updateNarratorPromptEntry();
    });
    document.getElementById('reset-narrator-prompt-btn').addEventListener('click', () => {
      showNarratorPrompt('');
    });

    document.getElementById('chat-settings-btn').addEventListener('click', async () => {
      loadThemePresetsDropdown();
      if (typeof loadCustomBubbleThemes === 'function') {
        loadCustomBubbleThemes();
      }
      if (!state.activeChatId) return;
      const chat = state.chats[state.activeChatId];
      const isGroup = chat.isGroup;
      document.getElementById('record-latest-api-call-label').textContent = isGroup
        ? '记录此群聊的 API 调用'
        : '记录此角色的 API 调用';
      document.getElementById('record-latest-api-call').checked = chat.recordLatestApiCall === true;
      window.ttsSettings.loadChat(chat);
      window.CharacterNetworkSettings?.loadChat(chat, openMemberEditor);
      if (window.CharacterBond) window.CharacterBond.loadSettingsUi(chat);
      const mcpEditor = document.getElementById('chat-mcp-permission-editor');
      const groupMcpNote = document.getElementById('group-mcp-permission-note');
      if (mcpEditor && groupMcpNote) {
        mcpEditor.style.display = isGroup ? 'none' : 'block';
        groupMcpNote.style.display = isGroup ? 'block' : 'none';
        if (!isGroup && window.mcpManager && typeof window.mcpManager.renderPermissionEditor === 'function') {
          window.mcpManager.renderPermissionEditor(mcpEditor, chat);
        }
      }

      const weatherSection = document.getElementById('weather-settings-section');
      if (isGroup) {
        weatherSection.style.display = 'none';
      } else {
        weatherSection.style.display = 'block';

        // 读取配置
        const wSettings = chat.settings.weather || {};

        const weatherSwitch = document.getElementById('enable-weather-switch');
        const weatherConfigContainer = document.getElementById('weather-config-container');

        weatherSwitch.checked = wSettings.enabled || false;
        weatherConfigContainer.style.display = wSettings.enabled ? 'block' : 'none';

        // 绑定开关显示隐藏
        weatherSwitch.onclick = (e) => {
          weatherConfigContainer.style.display = e.target.checked ? 'block' : 'none';
        };

        // 回显 User 数据
        document.getElementById('user-virtual-city').value = wSettings.userVirtualCity || '';
        document.getElementById('user-city-lat').value = wSettings.userLat || '';
        document.getElementById('user-city-lon').value = wSettings.userLon || '';
        if (wSettings.userRealCity) {
          document.getElementById('user-city-result').textContent = `已映射: ${wSettings.userRealCity} (${wSettings.userLat}, ${wSettings.userLon})`;
          document.getElementById('user-city-result').style.color = 'green';
        } else {
          document.getElementById('user-city-result').textContent = '未设置映射';
          document.getElementById('user-city-result').style.color = '#007bff';
        }

        // 回显 Char 数据
        document.getElementById('char-virtual-city').value = wSettings.charVirtualCity || '';
        document.getElementById('char-city-lat').value = wSettings.charLat || '';
        document.getElementById('char-city-lon').value = wSettings.charLon || '';
        if (wSettings.charRealCity) {
          document.getElementById('char-city-result').textContent = `已映射: ${wSettings.charRealCity} (${wSettings.charLat}, ${wSettings.charLon})`;
          document.getElementById('char-city-result').style.color = 'green';
        } else {
          document.getElementById('char-city-result').textContent = '未设置映射';
          document.getElementById('char-city-result').style.color = '#007bff';
        }
      }
      const switchGreetingGroup = document.getElementById('switch-greeting-group');
      if (!isGroup && chat.settings.alternateGreetings && chat.settings.alternateGreetings.length > 0) {
        switchGreetingGroup.style.display = 'block';
      } else {
        switchGreetingGroup.style.display = 'none';
      }

      document.getElementById('chat-name-group').style.display = 'block';
      document.getElementById('my-persona-group').style.display = 'block';
      document.getElementById('my-avatar-group').style.display = 'block';
      document.getElementById('my-group-nickname-group').style.display = isGroup ? 'block' : 'none';
      document.getElementById('my-real-name-group').hidden = isGroup;
      document.getElementById('my-nickname-group').style.display = isGroup ? 'none' : 'block';
      document.getElementById('group-avatar-group').style.display = isGroup ? 'block' : 'none';
      document.getElementById('group-members-group').style.display = isGroup ? 'block' : 'none';
      const spectatorMemoryGroup = document.getElementById('spectator-memory-settings-group');
      if (isGroup && chat.isSpectatorGroup) {
        spectatorMemoryGroup.style.display = 'block';
        const spectatorMemoryBtn = document.getElementById('spectator-memory-settings-btn');
        spectatorMemoryBtn.onclick = async () => {
          const selected = await showSpectatorMemorySelectionModal(chat.members, chat.settings.spectatorIncludeUserMemoryForMemberIds);
          if (selected !== null) {
            chat.settings.spectatorIncludeUserMemoryForMemberIds = selected;
            await showCustomAlert('已保存', '旁观记忆设置将在下次「推进剧情」时生效。');
          }
        };
      } else {
        spectatorMemoryGroup.style.display = 'none';
      }
      document.getElementById('ai-persona-group').style.display = isGroup ? 'none' : 'block';
      document.getElementById('ai-avatar-group').style.display = isGroup ? 'none' : 'block';
      document.getElementById('assign-group-section').style.display = isGroup ? 'none' : 'block';
      document.getElementById('ai-original-name-group').style.display = isGroup ? 'none' : 'block';
      window.CharacterIdentity?.renderSettings(chat);
      window.CharacterTodos.renderSettings(chat);
      document.getElementById('ai-voice-id-group').style.display = isGroup ? 'none' : 'block';
      document.getElementById('todo-list-setting-group').style.display = isGroup ? 'none' : 'flex';
      document.getElementById('offline-mode-group').style.display = 'block'; // 群聊和单聊都显示线下模式
      document.getElementById('ai-cooldown-group').style.display = isGroup ? 'none' : 'block';
      document.getElementById('group-cooldown-group').style.display = isGroup ? 'block' : 'none';
      // 记忆存档功能现在支持群聊
      document.getElementById('memory-archive-section').style.display = 'block';
      document.getElementById('export-character-full-btn').style.display = isGroup ? 'none' : 'block';
      document.getElementById('chat-name-input').value = chat.name;
      document.getElementById('chat-background-qzone-only-select').value =
        chat.settings.backgroundQzoneOnly == null ? 'null' : String(chat.settings.backgroundQzoneOnly);

      // 加载角色国籍和动态货币开关
      characterCountryGroup.hidden = isGroup;
      dynamicCurrencyGroup.hidden = isGroup;
      characterCountryPicker.open = false;
      if (!isGroup) {
        selectCharacterCountry(chat.country);
        dynamicCurrencySwitch.checked = Boolean(chat.settings.enableDynamicCurrency);
        currencyAmountInput.value = '';
        currencyFromSelect.value = CURRENCY_MAP[selectedCharacterCountry].code;
        currencyToSelect.value = currencyFromSelect.value === 'CNY' ? 'USD' : 'CNY';
        updateCurrencyConversion();
      }

      document.getElementById('my-persona').value = chat.settings.myPersona;
      document.getElementById('my-avatar-preview').src = chat.settings.myAvatar || (isGroup ? defaultMyGroupAvatar : defaultAvatar);
      document.getElementById('max-memory').value = chat.settings.maxMemory;
      window.ShortTermMemory.load(chat);
      document.getElementById('linked-memory-count').value = chat.settings.linkedMemoryCount || 10;
      const bgPreview = document.getElementById('bg-preview');
      document.getElementById('reset-chat-background-btn').disabled = !chat.settings.background;
      if (chat.settings.background) {
        bgPreview.src = chat.settings.background;
        bgPreview.style.display = 'block';
      } else {
        bgPreview.removeAttribute('src');
        bgPreview.style.display = 'none';
      }
      document.getElementById('lyrics-position-group').style.display = 'block';

      document.getElementById('single-char-background-activity-group').style.display = isGroup ? 'none' : 'block';
      document.getElementById('group-background-activity-group').style.display = isGroup ? 'block' : 'none';




      const timePerceptionToggle = document.getElementById('time-perception-toggle');
      const timeZoneGroup = document.getElementById('time-zone-group');
      timePerceptionToggle.checked = chat.settings.enableTimePerception;
      timeZoneGroup.style.display = timePerceptionToggle.checked ? 'block' : 'none';
      if (window.TimeAwareness) window.TimeAwareness.loadSettingsUi(chat);
      window.MemoryWorldTimeUI?.mount(chat);


      window.TimeAwareness?.updateRoleTimePreview(true);
      document.getElementById('enable-synth-music-switch').checked = chat.settings.enableSynthMusic || false;
      narratorModeToggle.checked = chat.settings.enableNarratorMode || false;
      document.getElementById('enable-chat-files-toggle').checked = window.ChatFiles?.enabled(chat) === true;
      defaultNarratorPrompt = getDefaultNarratorPrompt(isGroup);
      narratorPromptDraft = typeof chat.settings.customNarratorPrompt === 'string' ? chat.settings.customNarratorPrompt.trim() : '';
      if (narratorPromptDraft === defaultNarratorPrompt) narratorPromptDraft = '';
      document.getElementById('narrator-prompt-meeting-hint').hidden = isGroup;
      updateNarratorPromptEntry();
      
      // 加载双语模式设置
      document.getElementById('bilingual-mode-toggle').checked = chat.settings.enableBilingualMode || false;
      document.getElementById('bilingual-display-mode-select').value = chat.settings.bilingualDisplayMode || 'outside';
      document.getElementById('bilingual-display-mode-group').style.display = 
        (chat.settings.enableBilingualMode) ? 'flex' : 'none';
      if (window.languagePolicy) window.languagePolicy.loadSettingsUi(chat);
      
      if (isGroup) {
        document.getElementById('bilingual-characters-group').style.display = 
          (chat.settings.enableBilingualMode) ? 'block' : 'none';

        const bilingualCharsContainer = document.getElementById('bilingual-chars-checkboxes-container');
        bilingualCharsContainer.innerHTML = '';
        const bilingualCharacters = chat.settings.bilingualCharacters || [];
        
        chat.members.forEach(member => {
          const isChecked = bilingualCharacters.includes(member.originalName);
          const label = document.createElement('label');
          label.innerHTML = `<input type="checkbox" value="${member.originalName}" ${isChecked ? 'checked' : ''}> ${member.groupNickname} (${member.originalName})`;
          bilingualCharsContainer.appendChild(label);
        });

        const bilingualSelectBox = document.querySelector('#bilingual-chars-multiselect .select-box');
        
        function updateBilingualSelectionDisplay() {
          const checkedBoxes = bilingualCharsContainer.querySelectorAll('input:checked');
          const displayText = document.querySelector('#bilingual-chars-multiselect .selected-options-text');

          if (checkedBoxes.length === 0) {
            displayText.textContent = '全员生效';
          } else if (checkedBoxes.length > 2) {
            displayText.textContent = `已选择 ${checkedBoxes.length} 个角色`;
          } else {
            const displayItems = Array.from(checkedBoxes).map(cb => {
              return cb.parentElement.textContent.trim().split(' (')[0];
            });
            displayText.textContent = displayItems.join(', ');
          }
        }
        
        updateBilingualSelectionDisplay();

        const newBilingualSelectBox = bilingualSelectBox.cloneNode(true);
        bilingualSelectBox.parentNode.replaceChild(newBilingualSelectBox, bilingualSelectBox);
        newBilingualSelectBox.addEventListener('click', (e) => {
          e.stopPropagation();
          if (state.globalSettings.dropdownPopupMode) {
            showMultiselectPopup('语言与翻译生效角色', bilingualCharsContainer, updateBilingualSelectionDisplay);
          } else {
            bilingualCharsContainer.classList.toggle('visible');
            newBilingualSelectBox.classList.toggle('expanded');
          }
        });
        bilingualCharsContainer.addEventListener('change', updateBilingualSelectionDisplay);
        
        document.getElementById('group-background-activity-switch').checked = chat.settings.enableBackgroundActivity;
        document.getElementById('my-group-nickname-input').value = chat.settings.myNickname || '';
        document.getElementById('group-avatar-preview').src = chat.settings.groupAvatar || defaultGroupAvatar;
        document.getElementById('group-action-cooldown-input').value = chat.settings.actionCooldownMinutes || 10;


        document.getElementById('single-char-background-activity-group').style.display = 'none';
        renderGroupMemberSettings(chat.members);

        // 群聊也需要加载表情包识图与智能匹配设置
        document.getElementById('enable-sticker-vision-checkbox').checked = chat.settings.enableStickerVision || false;
        document.getElementById('enable-sticker-smart-match-checkbox').checked = chat.settings.enableStickerSmartMatch || false;
      } else {
        document.getElementById('bilingual-characters-group').style.display = 'none';
        document.getElementById('single-char-background-activity-group').style.display = 'block';
        document.getElementById('enable-todo-list-switch').checked = chat.settings.enableTodoList || false;
        // --- 修复天气设置回显逻辑 ---
        const weatherSection = document.getElementById('weather-settings-section');
        weatherSection.style.display = 'block';

        // 读取当前角色的配置
        const wSettings = chat.settings.weather || {};

        const weatherSwitch = document.getElementById('enable-weather-switch');
        const weatherConfigContainer = document.getElementById('weather-config-container');

        weatherSwitch.checked = wSettings.enabled || false;
        weatherConfigContainer.style.display = wSettings.enabled ? 'block' : 'none';

        // 绑定开关显示隐藏 (防止事件重复绑定，先移除再添加，或者依赖 HTML onclick 逻辑)
        weatherSwitch.onclick = (e) => {
          weatherConfigContainer.style.display = e.target.checked ? 'block' : 'none';
        };

        // 1. 回显 User 数据
        document.getElementById('user-virtual-city').value = wSettings.userVirtualCity || '';

        // 【关键修复】: 显式设置搜索框的值为已保存的城市名，如果没有则清空
        const userRealCityInput = document.getElementById('user-real-city-search');
        userRealCityInput.value = wSettings.userRealCity || '';
        userRealCityInput.dataset.realName = wSettings.userRealCity || ''; // 同步 dataset

        document.getElementById('user-city-lat').value = wSettings.userLat || '';
        document.getElementById('user-city-lon').value = wSettings.userLon || '';

        if (wSettings.userRealCity) {
          document.getElementById('user-city-result').textContent = `已映射: ${wSettings.userRealCity} (${wSettings.userLat}, ${wSettings.userLon})`;
          document.getElementById('user-city-result').style.color = 'green';
        } else {
          document.getElementById('user-city-result').textContent = '未设置映射';
          document.getElementById('user-city-result').style.color = '#007bff';
        }

        // 2. 回显 Char 数据
        document.getElementById('char-virtual-city').value = wSettings.charVirtualCity || '';

        // 【关键修复】: 显式设置搜索框的值为已保存的城市名，如果没有则清空
        const charRealCityInput = document.getElementById('char-real-city-search');
        charRealCityInput.value = wSettings.charRealCity || '';
        charRealCityInput.dataset.realName = wSettings.charRealCity || ''; // 同步 dataset

        document.getElementById('char-city-lat').value = wSettings.charLat || '';
        document.getElementById('char-city-lon').value = wSettings.charLon || '';

        if (wSettings.charRealCity) {
          document.getElementById('char-city-result').textContent = `已映射: ${wSettings.charRealCity} (${wSettings.charLat}, ${wSettings.charLon})`;
          document.getElementById('char-city-result').style.color = 'green';
        } else {
          document.getElementById('char-city-result').textContent = '未设置映射';
          document.getElementById('char-city-result').style.color = '#007bff';
        }
        document.getElementById('char-background-activity-switch').checked = chat.settings.enableBackgroundActivity;
        injectThoughtToggle.checked = !!chat.settings.injectLatestThought;
        injectThoughtRounds.value = getThoughtInjectionRounds(chat.settings.thoughtInjectionRounds);
        updateThoughtInjectionFields();
        const onlineOnlyRestriction = chat.settings.enableOnlineOnlyRestriction;
        document.getElementById('online-only-restriction-select').value = onlineOnlyRestriction == null ? 'null' : String(onlineOnlyRestriction);
        document.getElementById('char-auto-cart-clear-switch').checked = chat.settings.enableAutoCartClear || false;
        
        // 新增：加载后台查看用户手机设置
        const charViewMyPhoneBgSelect = document.getElementById('char-view-myphone-bg-select');
        if (chat.settings.enableViewMyPhoneInBackground === null || chat.settings.enableViewMyPhoneInBackground === undefined) {
          charViewMyPhoneBgSelect.value = 'null';
        } else {
          charViewMyPhoneBgSelect.value = String(chat.settings.enableViewMyPhoneInBackground);
        }
        document.getElementById('char-view-myphone-chance-input').value = chat.settings.viewMyPhoneChance !== null && chat.settings.viewMyPhoneChance !== undefined ? chat.settings.viewMyPhoneChance : '';

        // 旧设置没有模式字段，按原有范围读取。
        document.getElementById('reply-count-range-group').style.display = 'flex';
        const savedReplyCountMode = chat.settings.replyCountMode;
        const replyCountMode = ['less', 'more'].includes(savedReplyCountMode) ? savedReplyCountMode : 'range';
        replyCountConfig.querySelector(`input[name="reply-count-mode"][value="${replyCountMode}"]`).checked = true;
        replyCountToggle.checked = chat.settings.enableMultiReply || false;
        minReplyCountInput.value = chat.settings.minReplyCount || 2;
        maxReplyCountInput.value = chat.settings.maxReplyCount || 5;
        replyCountThresholdInput.value = chat.settings.replyCountThreshold ?? 5;
        updateReplyCountFields();

        // 新增：读取AI行为控制设置
        const thoughtsSelect = document.getElementById('chat-enable-thoughts-select');
        if (chat.settings.enableThoughts === null || chat.settings.enableThoughts === undefined) {
          thoughtsSelect.value = 'null';
        } else {
          thoughtsSelect.value = String(chat.settings.enableThoughts);
        }

        const qzoneSelect = document.getElementById('chat-enable-qzone-actions-select');
        if (chat.settings.enableQzoneActions === null || chat.settings.enableQzoneActions === undefined) {
          qzoneSelect.value = 'null';
        } else {
          qzoneSelect.value = String(chat.settings.enableQzoneActions);
        }

        const viewMyPhoneSelect = document.getElementById('chat-enable-view-myphone-select');
        if (chat.settings.enableViewMyPhone === null || chat.settings.enableViewMyPhone === undefined) {
          viewMyPhoneSelect.value = 'null';
        } else {
          viewMyPhoneSelect.value = String(chat.settings.enableViewMyPhone);
        }

        const crossChatSelect = document.getElementById('chat-enable-cross-chat-select');
        if (chat.settings.enableCrossChat === null || chat.settings.enableCrossChat === undefined) {
          crossChatSelect.value = 'null';
        } else {
          crossChatSelect.value = String(chat.settings.enableCrossChat);
        }

        // 更新全局设置状态显示
        document.getElementById('global-thoughts-status').textContent = state.globalSettings.enableThoughts ? '开启' : '关闭';
        document.getElementById('global-qzone-status').textContent = state.globalSettings.enableQzoneActions ? '开启' : '关闭';
        document.getElementById('global-view-myphone-status').textContent = state.globalSettings.enableViewMyPhone ? '开启' : '关闭';
        document.getElementById('global-cross-chat-status').textContent = state.globalSettings.enableCrossChat !== false ? '开启' : '关闭';

        // 加载表情包识图设置
        document.getElementById('enable-sticker-vision-checkbox').checked = chat.settings.enableStickerVision || false;

        // 加载表情包智能匹配设置
        document.getElementById('enable-sticker-smart-match-checkbox').checked = chat.settings.enableStickerSmartMatch || false;

        document.getElementById('ai-original-name-input').value = chat.originalName;
        // TTS fields are loaded for both single and group settings above.

        document.getElementById('ai-voice-lang-group').style.display = isGroup ? 'none' : 'block';
        document.getElementById('ai-voice-lang-select').value = chat.settings.ttsLanguage || '';
        document.getElementById('chat-show-seconds-switch').checked = chat.settings.showSeconds !== undefined ? chat.settings.showSeconds : (state.globalSettings.showSeconds || false);
        document.getElementById('enable-tts-switch').checked = chat.settings.enableTts !== false;
        document.getElementById('enable-real-voice-switch').checked = chat.settings.enableRealVoice !== false;
        document.getElementById('real-voice-operation-select').value = chat.settings.realVoiceOperation || 'tap';
        document.getElementById('voice-understanding-mode-select').value = chat.settings.voiceUnderstandingMode || 'auto';
        document.getElementById('voice-transcription-url-input').value = chat.settings.voiceTranscriptionUrl || '';
        document.getElementById('voice-transcription-model-input').value = chat.settings.voiceTranscriptionModel || 'whisper-1';
        document.getElementById('voice-transcription-key-input').value = chat.settings.voiceTranscriptionKey || '';
        document.getElementById('voice-max-duration-select').value = String(chat.settings.voiceMaxDuration || 60);
        document.getElementById('voice-confirm-transcript-switch').checked = chat.settings.voiceConfirmTranscript !== false;
        document.getElementById('voice-call-input-mode-select').value = chat.settings.voiceCallInputMode || 'text';
        document.getElementById('voice-call-understanding-select').value = chat.settings.voiceCallUnderstandingMode || 'same';
        document.getElementById('voice-call-text-fallback-switch').checked = chat.settings.voiceCallTextFallback !== false;
        if (window.voiceRecording?.refreshSettingsUi) window.voiceRecording.refreshSettingsUi();
        document.getElementById('ai-persona').value = chat.settings.aiPersona;
        
        // 动态年龄设置回显
        document.getElementById('ai-dynamic-age-toggle').checked = chat.settings.enableDynamicAge || false;
        document.getElementById('ai-birthday-input-group').style.display = chat.settings.enableDynamicAge ? 'block' : 'none';
        
        document.getElementById('ai-dynamic-age-toggle').addEventListener('change', (e) => {
            document.getElementById('ai-birthday-input-group').style.display = e.target.checked ? 'block' : 'none';
        });
        
        const birthday = chat.settings.aiBirthday || {};
        document.getElementById('ai-birthday-year').value = birthday.year || '';
        document.getElementById('ai-birthday-month').value = birthday.month || '';
        document.getElementById('ai-birthday-day').value = birthday.day || '';
        
        document.getElementById('ai-avatar-preview').src = chat.settings.aiAvatar || defaultAvatar;
        document.getElementById('my-real-name-input').value = chat.settings.myRealName || '';
        document.getElementById('my-nickname-input').value = chat.settings.myNickname || '我';
        document.getElementById('ai-action-cooldown-input').value = chat.settings.actionCooldownMinutes || 10;
        const select = document.getElementById('assign-group-select');
        select.innerHTML = '<option value="">未分组</option>';
        const groups = await db.qzoneGroups.toArray();
        groups.forEach(group => {
          const option = document.createElement('option');
          option.value = group.id;
          option.textContent = group.name;
          if (chat.groupId === group.id) option.selected = true;
          select.appendChild(option);
        });
        const lyricsPos = chat.settings.lyricsPosition || {
          vertical: 'top',
          horizontal: 'center',
          offset: 10
        };
        document.getElementById('lyrics-vertical-pos').value = lyricsPos.vertical;
        document.getElementById('lyrics-horizontal-pos').value = lyricsPos.horizontal;
        document.getElementById('lyrics-offset-input').value = lyricsPos.offset;
      }

      // 群聊和单聊都加载线下模式设置
      const offlineModeToggle = document.getElementById('offline-mode-toggle');
      const offlineModeOptions = document.getElementById('offline-mode-options');
      const offlineMinInput = document.getElementById('offline-min-length-input');
      const offlineMaxInput = document.getElementById('offline-max-length-input');
      offlineModeToggle.checked = chat.settings.isOfflineMode || false;
      offlineModeOptions.style.display = offlineModeToggle.checked ? 'block' : 'none';
      offlineMinInput.value = chat.settings.offlineMinLength || 100;
      offlineMaxInput.value = chat.settings.offlineMaxLength || 300;
      const offlineContinuousToggle = document.getElementById('offline-continuous-layout-toggle');
      if (offlineContinuousToggle) offlineContinuousToggle.checked = chat.settings.offlineContinuousLayout || false;
      await renderOfflinePresetSelector(chat);



      const worldBookCheckboxesContainer = document.getElementById('world-book-checkboxes-container');
      worldBookCheckboxesContainer.innerHTML = '';

      const [allCategories, allBooks] = await Promise.all([
        db.worldBookCategories.toArray(),
        db.worldBooks.toArray()
      ]);
      window.CharacterNetworkSettings?.setCategories(allCategories);

      const linkedBookIds = new Set(chat.settings.linkedWorldBookIds || []);

      if (allBooks.length === 0) {
        worldBookCheckboxesContainer.innerHTML = '<p style="text-align:center; color: #8a8a8a;">还没有创建任何世界书</p>';
      } else {

        allCategories.forEach(cat => {
          const booksInCategory = allBooks.filter(book => book.categoryId === cat.id);
          if (booksInCategory.length > 0) {
            const categoryHeader = document.createElement('h4');
            categoryHeader.textContent = cat.name;
            categoryHeader.style.cssText = 'margin: 10px 0 5px; color: #555; border-bottom: 1px solid #eee; padding-bottom: 3px;';
            worldBookCheckboxesContainer.appendChild(categoryHeader);

            booksInCategory.forEach(book => {
              // 全局世界书自动勾选
              const isChecked = linkedBookIds.has(book.id) || book.isGlobal === true;
              const label = document.createElement('label');
              const globalTag = book.isGlobal ? ' <span style="color: #ff5722; font-size: 12px;">[全局]</span>' : '';
              label.innerHTML = `<input type="checkbox" value="book_${book.id}" ${isChecked ? 'checked' : ''}> ${book.name}${globalTag}`;
              worldBookCheckboxesContainer.appendChild(label);
            });
          }
        });


        const uncategorizedBooks = allBooks.filter(book => !book.categoryId);
        if (uncategorizedBooks.length > 0) {
          const bookHeader = document.createElement('h4');
          bookHeader.textContent = '未分类';
          bookHeader.style.cssText = 'margin: 15px 0 5px; color: #555; border-bottom: 1px solid #eee; padding-bottom: 3px;';
          worldBookCheckboxesContainer.appendChild(bookHeader);

          uncategorizedBooks.forEach(book => {
            // 全局世界书自动勾选
            const isChecked = linkedBookIds.has(book.id) || book.isGlobal === true;
            const label = document.createElement('label');
            const globalTag = book.isGlobal ? ' <span style="color: #ff5722; font-size: 12px;">[全局]</span>' : '';
            label.innerHTML = `<input type="checkbox" value="book_${book.id}" ${isChecked ? 'checked' : ''}> ${book.name}${globalTag}`;
            worldBookCheckboxesContainer.appendChild(label);
          });
        }
      }


      updateWorldBookSelectionDisplay();

      const linkMemoryToggle = document.getElementById('link-memory-toggle');
      const linkedMemorySelection = document.getElementById('linked-memory-selection');
      const linkedChatsContainer = document.getElementById('linked-chats-checkboxes-container');
      const linkedMemoryIds = chat.settings.linkedMemoryChatIds || [];
      linkMemoryToggle.checked = linkedMemoryIds.length > 0;
      linkedMemorySelection.style.display = linkMemoryToggle.checked ? 'block' : 'none';
      linkedChatsContainer.innerHTML = '';
      Object.values(state.chats).forEach(c => {
        if (c.id === chat.id) return;
        const isChecked = linkedMemoryIds.includes(c.id);
        const prefix = c.isGroup ? '[群聊]' : '[私聊]';
        const label = document.createElement('label');
        label.innerHTML = `<input type="checkbox" value="${c.id}" ${isChecked ? 'checked' : ''}> ${prefix} ${c.name}`;
        linkedChatsContainer.appendChild(label);
      });

      function updateLinkedMemorySelectionDisplay() {
        const checkedBoxes = linkedChatsContainer.querySelectorAll('input:checked');
        const displayText = linkedMemorySelection.querySelector('.selected-options-text');
        if (checkedBoxes.length === 0) {
          displayText.textContent = '-- 点击选择 --';
        } else if (checkedBoxes.length > 2) {
          displayText.textContent = `已选择 ${checkedBoxes.length} 项`;
        } else {
          displayText.textContent = Array.from(checkedBoxes).map(cb => cb.parentElement.textContent.trim()).join(', ');
        }
      }
      updateLinkedMemorySelectionDisplay();
      linkMemoryToggle.addEventListener('change', () => {
        linkedMemorySelection.style.display = linkMemoryToggle.checked ? 'block' : 'none';
      });
      const linkedMemorySelectBox = linkedMemorySelection.querySelector('.select-box');
      const newLinkedMemorySelectBox = linkedMemorySelectBox.cloneNode(true);
      linkedMemorySelectBox.parentNode.replaceChild(newLinkedMemorySelectBox, linkedMemorySelectBox);
      newLinkedMemorySelectBox.addEventListener('click', (e) => {
        e.stopPropagation();
        if (state.globalSettings.dropdownPopupMode) {
          showMultiselectPopup('挂载聊天记忆', linkedChatsContainer, updateLinkedMemorySelectionDisplay);
        } else {
          linkedChatsContainer.classList.toggle('visible');
          newLinkedMemorySelectBox.classList.toggle('expanded');
        }
      });
      linkedChatsContainer.addEventListener('change', updateLinkedMemorySelectionDisplay);
      const themeRadio = document.querySelector(`input[name="theme-select"][value="${chat.settings.theme || 'default'}"]`);
      if (themeRadio) themeRadio.checked = true;
      const chatFontSizeSlider = document.getElementById('chat-font-size-slider');
      chatFontSizeSlider.value = chat.settings.fontSize || chatFontSizeSlider.defaultValue;
      const customCssInput = document.getElementById('custom-css-input');
      customCssInput.value = chat.settings.customCss || '';
      customCssInput.dispatchEvent(new Event('input', { bubbles: true }));
      window.GroupMemoryUI?.load(chat);
      document.getElementById('auto-memory-toggle').checked = chat.settings.enableAutoMemory || false;
      document.getElementById('auto-memory-interval').value = chat.settings.autoMemoryInterval || 20;
      document.getElementById('diary-mode-toggle').checked = chat.settings.enableDiaryMode || false;
      document.getElementById('structured-memory-toggle').checked = chat.settings.enableStructuredMemory || false;
      
      // 加载记忆模式选择器
      const memoryMode = chat.settings.memoryMode || (chat.settings.enableStructuredMemory ? 'structured' : 'diary');
      document.querySelectorAll('#memory-mode-selector .memory-mode-option').forEach(o => {
        o.classList.toggle('active', o.dataset.mode === memoryMode);
      });
      // 显示/隐藏日记模式子选项
      const diaryOptions = document.getElementById('diary-mode-options');
      if (diaryOptions) diaryOptions.style.display = (memoryMode === 'diary') ? 'flex' : 'none';
      
      // 加载限制长期记忆设置
      document.getElementById('limit-memory-toggle').checked = chat.settings.limitLongTermMemory || false;
      document.getElementById('memory-limit-count').value = chat.settings.longTermMemoryLimit || 50;
      document.getElementById('memory-limit-input-group').style.display = 
        (chat.settings.limitLongTermMemory) ? 'block' : 'none';
      
      document.getElementById('show-hidden-msg-toggle').checked = chat.settings.showHiddenMessages || false;

      // 加载并显示/隐藏角色知晓窥屏开关（仅单聊）
      const phoneViewingAwarenessGroup = document.getElementById('phone-viewing-awareness-group');
      if (!isGroup) {
        phoneViewingAwarenessGroup.style.display = 'flex';
        document.getElementById('phone-viewing-awareness-toggle').checked = chat.settings.phoneViewingAwareness || false;
      } else {
        phoneViewingAwarenessGroup.style.display = 'none';
      }

      // 加载一起听时长感知开关（仅单聊）
      const musicTimeAwarenessGroup = document.getElementById('music-time-awareness-group');
      if (!isGroup) {
        musicTimeAwarenessGroup.style.display = 'flex';
        document.getElementById('music-time-awareness-toggle').checked = chat.settings.enableMusicTimeAwareness || false;
      } else {
        musicTimeAwarenessGroup.style.display = 'none';
      }

      // 加载情侣空间感知开关（仅单聊）
      const coupleSpacePromptGroup = document.getElementById('couple-space-prompt-group');
      const coupleSpaceContentGroup = document.getElementById('couple-space-content-group');
      const coupleSpaceNotifyGroup = document.getElementById('couple-space-notify-group');
      if (!isGroup) {
        coupleSpacePromptGroup.style.display = 'flex';
        coupleSpaceContentGroup.style.display = 'flex';
        coupleSpaceNotifyGroup.style.display = 'flex';
        document.getElementById('couple-space-prompt-toggle').checked = chat.settings.enableCoupleSpacePrompt || false;
        document.getElementById('couple-space-content-toggle').checked = chat.settings.enableCoupleSpaceContent || false;
        document.getElementById('couple-space-notify-toggle').checked = chat.settings.enableCoupleSpaceNotify || false;
      } else {
        coupleSpacePromptGroup.style.display = 'none';
        coupleSpaceContentGroup.style.display = 'none';
        coupleSpaceNotifyGroup.style.display = 'none';
      }

      setTimeout(() => {
        updateTokenCountDisplay();

        const inputsToWatch = [
          'ai-persona', 'my-persona', 'max-memory',
          'linked-memory-count', 'auto-memory-toggle', 'auto-memory-interval',
          'diary-mode-toggle', 'structured-memory-toggle',
          'offline-mode-toggle', 'offline-min-length-input',
          'offline-max-length-input', 'offline-preset-select'
        ];

        inputsToWatch.forEach(id => {
          const el = document.getElementById(id);
          if (el) {
            el.addEventListener('input', updateTokenCountDisplay);
          }
        });

        // 为多选框容器添加事件监听
        document.getElementById('world-book-checkboxes-container').addEventListener('change', updateTokenCountDisplay);
        document.getElementById('linked-chats-checkboxes-container').addEventListener('change', updateTokenCountDisplay);
        document.getElementById('link-memory-toggle').addEventListener('change', updateTokenCountDisplay);
      }, 100);

      // 渲染记忆库列表
      renderMemoryArchiveList();

      // 加载视频通话优化设置
      if (typeof window.loadVideoOptimizationSettings === 'function') {
        window.loadVideoOptimizationSettings(chat);
      }

      if (state.globalSettings.cleanChatDetail && typeof window.openCleanChatDetail === 'function') {
        // 整洁模式：先让原有回显完成，再构建Tab界面
        showScreen('chat-settings-screen');
        setTimeout(() => window.openCleanChatDetail(), 50);
      } else {
        showScreen('chat-settings-screen');
      }
    });



    function renderGroupMemberSettings(members) {
      const container = document.getElementById('group-members-settings');
      container.innerHTML = '';
      members.forEach(member => {
        const div = document.createElement('div');
        div.className = 'member-editor';
        div.dataset.memberId = member.id;




        const memberAvatar = member.avatar || (state.chats[member.id] ? state.chats[member.id].settings.aiAvatar : defaultGroupMemberAvatar);

        div.innerHTML = `<img src="${memberAvatar}" alt="${member.groupNickname}"><div class="member-name">${member.groupNickname}</div>`;
        div.addEventListener('click', () => openMemberEditor(member.id));
        container.appendChild(div);
      });
    }



    function openMemberEditor(memberId) {
      editingMemberId = memberId;
      const chat = state.chats[state.activeChatId];
      const member = chat.members.find(m => m.id === memberId);
      if (!member) return;

      document.getElementById('member-name-input').value = member.groupNickname;
      document.getElementById('member-persona-input').value = member.persona;
      window.CharacterNetworkSettings?.loadMember(chat, member);
      window.TimeAwareness?.loadMemberTimeZone(member);



      const memberAvatar = member.avatar || (state.chats[member.id] ? state.chats[member.id].settings.aiAvatar : defaultGroupMemberAvatar);
      document.getElementById('member-avatar-preview').src = memberAvatar;
      if (window.mcpManager && typeof window.mcpManager.renderPermissionEditor === 'function') {
        const characterProfile = state.chats[member.id];
        window.mcpManager.renderPermissionEditor(
          document.getElementById('member-mcp-permission-editor'),
          characterProfile || { settings: { mcp: member.mcp } }
        );
      }

      const modal = document.getElementById('member-settings-modal');
      modal.classList.add('visible');
      modal.querySelector('.modal-body').scrollTop = 0;
    }

    document.getElementById('cancel-member-settings-btn').addEventListener('click', () => {
      document.getElementById('member-settings-modal').classList.remove('visible');
      editingMemberId = null;
    });


    document.getElementById('save-member-settings-btn').addEventListener('click', async () => {
      if (!editingMemberId) return;
      const chat = state.chats[state.activeChatId];
      const member = chat.members.find(m => m.id === editingMemberId);
      if (!member) return;

      const newNickname = document.getElementById('member-name-input').value.trim();
      if (!newNickname) {
        alert("群昵称不能为空！");
        return;
      }
      member.groupNickname = newNickname;
      member.persona = document.getElementById('member-persona-input').value;
      window.CharacterNetworkSettings?.applyMember(chat, member);
      window.TimeAwareness?.saveMemberTimeZone(member);

      const newAvatarUrl = document.getElementById('member-avatar-preview').src;



      member.avatar = newAvatarUrl;


      const characterProfile = state.chats[member.id];
      if (window.mcpManager && typeof window.mcpManager.readPermissionEditor === 'function') {
        member.mcp = window.mcpManager.readPermissionEditor(
          document.getElementById('member-mcp-permission-editor')
        );
      }
      if (characterProfile) {
        characterProfile.settings.aiAvatar = newAvatarUrl;
        characterProfile.settings.mcp = member.mcp;
        await db.chats.put(characterProfile);
      }


      await db.chats.put(chat);


      renderGroupMemberSettings(chat.members);
      document.getElementById('member-settings-modal').classList.remove('visible');
      editingMemberId = null;
    });

    document.getElementById('reset-theme-btn').addEventListener('click', () => {
      document.getElementById('theme-default').checked = true;
    });

    // --- 自定义主题按钮事件绑定 ---
    const addCustomThemeBtn = document.getElementById('add-custom-theme-btn');
    if (addCustomThemeBtn) {
        addCustomThemeBtn.addEventListener('click', () => {
            const nameInput = document.getElementById('custom-theme-name');
            const userColor = document.getElementById('custom-user-bubble-color').value;
            const aiColor = document.getElementById('custom-ai-bubble-color').value;
            const themeName = nameInput.value.trim();

            if (!themeName) {
                alert('请输入自定义颜色名称！');
                return;
            }

            // 获取现有主题
            let customThemes = [];
            try {
                const saved = localStorage.getItem('custom_bubble_themes');
                if (saved) customThemes = JSON.parse(saved);
            } catch (e) {
                console.error("读取自定义主题失败", e);
            }

            // 创建新主题
            const newTheme = {
                id: 'custom_' + Date.now() + Math.floor(Math.random() * 1000),
                name: themeName,
                userColor: userColor,
                aiColor: aiColor
            };

            customThemes.push(newTheme);
            localStorage.setItem('custom_bubble_themes', JSON.stringify(customThemes));

            // 清空输入框并重新加载列表
            nameInput.value = '';
            if (typeof loadCustomBubbleThemes === 'function') {
                loadCustomBubbleThemes();
            }

            // 自动选中新添加的主题
            setTimeout(() => {
                const newRadio = document.getElementById(`theme-${newTheme.id}`);
                if (newRadio) {
                    newRadio.checked = true;
                    // 触发 change 事件以更新预览
                    newRadio.dispatchEvent(new Event('change', { bubbles: true }));
                }
            }, 50);

            showToast('自定义颜色预设已保存');
        });
    }

    const manageCustomThemesBtn = document.getElementById('manage-custom-themes-btn');
    if (manageCustomThemesBtn) {
        manageCustomThemesBtn.addEventListener('click', () => {
            renderCustomThemeManager();
            document.getElementById('custom-theme-manager-modal').classList.add('visible');
        });
    }

    const closeCustomThemeManagerBtn = document.getElementById('close-custom-theme-manager-btn');
    if (closeCustomThemeManagerBtn) {
        closeCustomThemeManagerBtn.addEventListener('click', () => {
            document.getElementById('custom-theme-manager-modal').classList.remove('visible');
        });
    }

    const deleteCustomThemeBtn = document.getElementById('delete-custom-theme-btn');
    if (deleteCustomThemeBtn) {
        deleteCustomThemeBtn.addEventListener('click', async () => {
            const checkboxes = document.querySelectorAll('.custom-theme-delete-checkbox:checked');
            if (checkboxes.length === 0) {
                alert('请先选择要删除的预设');
                return;
            }

            const confirmed = await showCustomConfirm('删除自定义颜色', `确定要删除选中的 ${checkboxes.length} 个颜色预设吗？`, {
                confirmButtonClass: 'btn-danger'
            });

            if (confirmed) {
                const idsToDelete = Array.from(checkboxes).map(cb => cb.dataset.id);
                
                let customThemes = [];
                try {
                    const saved = localStorage.getItem('custom_bubble_themes');
                    if (saved) customThemes = JSON.parse(saved);
                } catch (e) {}

                customThemes = customThemes.filter(theme => !idsToDelete.includes(theme.id));
                localStorage.setItem('custom_bubble_themes', JSON.stringify(customThemes));

                // 重新加载管理列表
                renderCustomThemeManager();
                
                // 重新加载设置面板里的选择列表
                if (typeof loadCustomBubbleThemes === 'function') {
                    loadCustomBubbleThemes();
                }

                // 如果当前选中的主题被删除了，重置为 default
                const currentChecked = document.querySelector('input[name="theme-select"]:checked');
                if (currentChecked && idsToDelete.includes(currentChecked.value)) {
                    document.getElementById('theme-default').checked = true;
                    document.getElementById('theme-default').dispatchEvent(new Event('change', { bubbles: true }));
                }

                showToast('已删除选中颜色预设');
            }
        });
    }

    const selectAllCustomThemesCheckbox = document.getElementById('select-all-custom-themes');
    if (selectAllCustomThemesCheckbox) {
        selectAllCustomThemesCheckbox.addEventListener('change', (e) => {
            const isChecked = e.target.checked;
            document.querySelectorAll('.custom-theme-delete-checkbox').forEach(cb => {
                cb.checked = isChecked;
            });
            updateCustomThemeDeleteBtnText();
        });
    }

    function renderCustomThemeManager() {
        const listContainer = document.getElementById('custom-theme-list');
        if (!listContainer) return;

        let customThemes = [];
        try {
            const saved = localStorage.getItem('custom_bubble_themes');
            if (saved) customThemes = JSON.parse(saved);
        } catch (e) {}

        if (customThemes.length === 0) {
            listContainer.innerHTML = '<p style="text-align: center; color: var(--text-secondary); padding: 20px 0;">暂无自定义颜色预设</p>';
            document.getElementById('select-all-custom-themes').checked = false;
            updateCustomThemeDeleteBtnText();
            return;
        }

        listContainer.innerHTML = customThemes.map(theme => `
            <div style="display: flex; align-items: center; padding: 10px; border-bottom: 1px solid var(--border-color);">
                <input type="checkbox" class="custom-theme-delete-checkbox" data-id="${theme.id}" style="margin-right: 10px; width: 18px; height: 18px; cursor: pointer;">
                <div style="display: flex; align-items: center; gap: 10px;">
                    <div style="width: 24px; height: 24px; border-radius: 50%; background: linear-gradient(135deg, ${theme.userColor} 50%, ${theme.aiColor} 50%); border: 1px solid #ccc;"></div>
                    <span>${escapeHTML(theme.name)}</span>
                </div>
            </div>
        `).join('');

        // 重新绑定列表里的 checkbox 事件
        document.querySelectorAll('.custom-theme-delete-checkbox').forEach(cb => {
            cb.addEventListener('change', () => {
                updateCustomThemeDeleteBtnText();
                // 同步全选框状态
                const allChecked = document.querySelectorAll('.custom-theme-delete-checkbox:not(:checked)').length === 0;
                document.getElementById('select-all-custom-themes').checked = allChecked;
            });
        });

        document.getElementById('select-all-custom-themes').checked = false;
        updateCustomThemeDeleteBtnText();
    }

    function updateCustomThemeDeleteBtnText() {
        const count = document.querySelectorAll('.custom-theme-delete-checkbox:checked').length;
        const btn = document.getElementById('delete-custom-theme-btn');
        if (btn) {
            btn.textContent = `删除 (${count})`;
        }
    }
    
    // 自定义颜色选择器实时预览
    const customUserColorInput = document.getElementById('custom-user-bubble-color');
    const customAiColorInput = document.getElementById('custom-ai-bubble-color');
    
    function previewCustomColorWhileSelecting() {
        const previewArea = document.getElementById('settings-preview-area');
        if (previewArea) {
            previewArea.style.setProperty('--custom-user-bg', customUserColorInput.value);
            previewArea.style.setProperty('--custom-ai-bg', customAiColorInput.value);
            // 强制将预览区的主题设为一个 custom 开头的值，以触发 CSS 变量应用
            previewArea.dataset.theme = 'custom_preview';
        }
    }

    if (customUserColorInput) customUserColorInput.addEventListener('input', previewCustomColorWhileSelecting);
    if (customAiColorInput) customAiColorInput.addEventListener('input', previewCustomColorWhileSelecting);




    document.getElementById('save-chat-settings-btn').addEventListener('click', async () => {
      if (!state.activeChatId) return;
      const chat = state.chats[state.activeChatId];
      if (!chat.isGroup) {
        try { window.ttsSettings.validateChat(); }
        catch (error) { await showCustomAlert('语音设置未完成', String(error.message).replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[char])); return; }
      }
      const previousRealName = chat.settings.myRealName;
      const previousPersona = chat.settings.aiPersona;
      const previousPersonaParagraphIds = chat.settings.personaParagraphIds;
      const replyCountEnabled = !chat.isGroup && replyCountToggle.checked;
      const replyCountDraft = chat.isGroup ? null : readReplyCountDraft();
      if (replyCountEnabled && replyCountDraft.invalidInput) {
        showToast(replyCountDraft.message, 'error');
        replyCountDraft.invalidInput.focus();
        return;
      }
      const thoughtRounds = injectThoughtRounds.valueAsNumber;
      const validThoughtRounds = Number.isInteger(thoughtRounds) && thoughtRounds === getThoughtInjectionRounds(thoughtRounds);
      if (!chat.isGroup && injectThoughtToggle.checked && !validThoughtRounds) {
        showToast('注入轮数请输入 1–10 之间的整数', 'error');
        injectThoughtRounds.focus();
        return;
      }
      const shouldOpenPetSetup = !chat.isGroup
        && !chat.settings.enableSharedPet
        && document.getElementById('shared-pet-switch').checked
        && chat.sharedPet?.status !== 'active';

      if (window.languagePolicy) {
        const languageError = window.languagePolicy.validateSettingsUi(document.getElementById('bilingual-mode-toggle').checked);
        if (languageError) {
          await showCustomAlert('语言设置未完成', languageError);
          return;
        }
      }

      const oldOfflineModeState = chat.settings.isOfflineMode || false;


      const newName = document.getElementById('chat-name-input').value.trim();
      if (!newName) return alert('备注名/群名不能为空！');
      try { await window.GroupMemoryUI?.save(chat); }
      catch (error) { showToast(error.message, 'error'); return; }
      if (!chat.isGroup && window.CharacterBond) {
        window.CharacterBond.setSwitches(
          chat,
          document.getElementById('character-spark-switch').checked,
          document.getElementById('shared-pet-switch').checked
        );
      }
      const remarkChangeMessage = chat.isGroup ? null : window.RemarkNames.recordChange(chat, newName, 'user');
      if (chat.isGroup) chat.name = newName;

      // 保存角色国籍
      if (!chat.isGroup) {
        chat.country = selectedCharacterCountry;
        chat.settings.enableDynamicCurrency = dynamicCurrencySwitch.checked;
      }

      const selectedThemeRadio = document.querySelector('input[name="theme-select"]:checked');
      chat.settings.theme = selectedThemeRadio ? selectedThemeRadio.value : 'default';
      chat.settings.fontSize = parseInt(document.getElementById('chat-font-size-slider').value);
      chat.settings.customCss = document.getElementById('custom-css-input').value.trim();
      chat.settings.myPersona = document.getElementById('my-persona').value;
      chat.settings.myAvatar = document.getElementById('my-avatar-preview').src;
      chat.settings.maxMemory = Math.max(1, parseInt(document.getElementById('max-memory').value) || 10);
      window.ShortTermMemory.save(chat);
      chat.settings.linkedMemoryCount = parseInt(document.getElementById('linked-memory-count').value) || 10;

      const checkedBookItems = document.querySelectorAll('#world-book-checkboxes-container input[type="checkbox"]:checked');
      const newLinkedBookIds = [];
      checkedBookItems.forEach(cb => {
        if (cb.value.startsWith('book_')) {
          newLinkedBookIds.push(cb.value.replace('book_', ''));
        }
      });
      chat.settings.linkedWorldBookIds = newLinkedBookIds;

      const linkMemoryToggleChecked = document.getElementById('link-memory-toggle').checked;
      if (linkMemoryToggleChecked) {
        const checkedChats = document.querySelectorAll('#linked-chats-checkboxes-container input:checked');
        chat.settings.linkedMemoryChatIds = Array.from(checkedChats).map(cb => cb.value);
      } else {
        chat.settings.linkedMemoryChatIds = [];
      }
      chat.settings.enableAutoMemory = document.getElementById('auto-memory-toggle').checked;
      chat.settings.autoMemoryInterval = parseInt(document.getElementById('auto-memory-interval').value) || 20;
      chat.settings.enableDiaryMode = document.getElementById('diary-mode-toggle').checked;
      chat.settings.enableStructuredMemory = document.getElementById('structured-memory-toggle').checked;
      
      // 保存记忆模式
      const activeMode = document.querySelector('#memory-mode-selector .memory-mode-option.active');
      if (activeMode) {
        chat.settings.memoryMode = activeMode.dataset.mode;
      }
      
      // 保存限制长期记忆设置
      chat.settings.limitLongTermMemory = document.getElementById('limit-memory-toggle').checked;
      chat.settings.longTermMemoryLimit = parseInt(document.getElementById('memory-limit-count').value) || 50;
      
      chat.settings.showHiddenMessages = document.getElementById('show-hidden-msg-toggle').checked;

      // 保存角色知晓窥屏设置
      if (!chat.isGroup) {
        chat.settings.phoneViewingAwareness = document.getElementById('phone-viewing-awareness-toggle').checked;
      }

      // 保存一起听时长感知设置
      if (!chat.isGroup) {
        chat.settings.enableMusicTimeAwareness = document.getElementById('music-time-awareness-toggle').checked;
      }

      // 保存情侣空间感知设置
      if (!chat.isGroup) {
        chat.settings.enableCoupleSpacePrompt = document.getElementById('couple-space-prompt-toggle').checked;
        chat.settings.enableCoupleSpaceContent = document.getElementById('couple-space-content-toggle').checked;
        chat.settings.enableCoupleSpaceNotify = document.getElementById('couple-space-notify-toggle').checked;
      }

      chat.settings.enableTimePerception = document.getElementById('time-perception-toggle').checked;
      chat.settings.timeZone = document.getElementById('time-zone-select').value;
      if (window.TimeAwareness) window.TimeAwareness.saveSettingsUi(chat);
      chat.settings.lyricsPosition = {
        vertical: document.getElementById('lyrics-vertical-pos').value,
        horizontal: document.getElementById('lyrics-horizontal-pos').value,
        offset: parseInt(document.getElementById('lyrics-offset-input').value) || 10
      };
      chat.settings.enableSynthMusic = document.getElementById('enable-synth-music-switch').checked;
      
      // 保存双语模式设置
      chat.settings.enableBilingualMode = document.getElementById('bilingual-mode-toggle').checked;
      chat.settings.bilingualDisplayMode = document.getElementById('bilingual-display-mode-select').value;
      if (window.languagePolicy) window.languagePolicy.saveSettingsUi(chat);
      
      const backgroundQzoneOnlyValue = document.getElementById('chat-background-qzone-only-select').value;
      chat.settings.backgroundQzoneOnly = backgroundQzoneOnlyValue === 'null' ? null : backgroundQzoneOnlyValue === 'true';

      if (chat.isGroup) {
        const checkedBilingualChars = document.querySelectorAll('#bilingual-chars-checkboxes-container input[type="checkbox"]:checked');
        const newBilingualChars = [];
        checkedBilingualChars.forEach(cb => {
          newBilingualChars.push(cb.value);
        });
        chat.settings.bilingualCharacters = newBilingualChars;
        chat.settings.enableBackgroundActivity = document.getElementById('group-background-activity-switch').checked;
        chat.settings.myNickname = document.getElementById('my-group-nickname-input').value.trim();
        chat.settings.groupAvatar = document.getElementById('group-avatar-preview').src;
        chat.settings.actionCooldownMinutes = parseInt(document.getElementById('group-action-cooldown-input').value) || 10;
        // 群聊也保存表情包识图与智能匹配，与单聊一致
        chat.settings.enableStickerVision = document.getElementById('enable-sticker-vision-checkbox').checked;
        chat.settings.enableStickerSmartMatch = document.getElementById('enable-sticker-smart-match-checkbox').checked;
        
        // 保存群聊线下模式设置
        const newOfflineModeState = document.getElementById('offline-mode-toggle').checked;
        chat.settings.isOfflineMode = newOfflineModeState;
        chat.settings.offlineMinLength = parseInt(document.getElementById('offline-min-length-input').value) || 100;
        chat.settings.offlineMaxLength = parseInt(document.getElementById('offline-max-length-input').value) || 300;
        chat.settings.offlinePresetId = document.getElementById('offline-preset-select').value || null;
        const offlineContinuousEl = document.getElementById('offline-continuous-layout-toggle');
        if (offlineContinuousEl) chat.settings.offlineContinuousLayout = offlineContinuousEl.checked;
        
        if (oldOfflineModeState === true && newOfflineModeState === false) {
          const switchInstruction = {
            role: 'system',
            content: '[系统指令：模式已切换！你现在回到了线上聊天模式。你的回复【必须】严格遵守线上模式的JSON数组格式，例如 [{"type": "text", "content": "你好"}]]',
            timestamp: Date.now(),
            isHidden: true
          };
          chat.history.push(switchInstruction);
          console.log("已成功注入“切换到线上模式”的系统指令。");
        }
      } else {
        chat.settings.enableBackgroundActivity = document.getElementById('char-background-activity-switch').checked;
        chat.settings.enableAutoCartClear = document.getElementById('char-auto-cart-clear-switch').checked;
        
        // 新增：保存后台查看用户手机设置
        const charViewMyPhoneBgSelect = document.getElementById('char-view-myphone-bg-select');
        if (charViewMyPhoneBgSelect.value === 'null') {
          chat.settings.enableViewMyPhoneInBackground = null;
        } else {
          chat.settings.enableViewMyPhoneInBackground = charViewMyPhoneBgSelect.value === 'true';
        }
        const charViewMyPhoneChanceInput = document.getElementById('char-view-myphone-chance-input');
        chat.settings.viewMyPhoneChance = charViewMyPhoneChanceInput.value.trim() === '' ? null : parseInt(charViewMyPhoneChanceInput.value);
        
        chat.settings.enableTodoList = document.getElementById('enable-todo-list-switch').checked;
        const newOfflineModeState = document.getElementById('offline-mode-toggle').checked;
        chat.settings.isOfflineMode = newOfflineModeState;
        const weatherEnabled = document.getElementById('enable-weather-switch').checked;
        const weatherSettings = {
          enabled: weatherEnabled,
          userVirtualCity: document.getElementById('user-virtual-city').value.trim(),
          userRealCity: document.getElementById('user-real-city-search').dataset.realName || chat.settings.weather?.userRealCity || '',
          userLat: parseFloat(document.getElementById('user-city-lat').value) || null,
          userLon: parseFloat(document.getElementById('user-city-lon').value) || null,

          charVirtualCity: document.getElementById('char-virtual-city').value.trim(),
          charRealCity: document.getElementById('char-real-city-search').dataset.realName || chat.settings.weather?.charRealCity || '',
          charLat: parseFloat(document.getElementById('char-city-lat').value) || null,
          charLon: parseFloat(document.getElementById('char-city-lon').value) || null
        };

        chat.settings.weather = weatherSettings;





        if (oldOfflineModeState === true && newOfflineModeState === false) {


          const switchInstruction = {
            role: 'system',
            content: '[系统指令：模式已切换！你现在回到了线上聊天模式。你的回复【必须】严格遵守线上模式的JSON数组格式，例如 [{"type": "text", "content": "你好"}]]',
            timestamp: Date.now(),
            isHidden: true
          };


          chat.history.push(switchInstruction);
          console.log("已成功注入“切换到线上模式”的系统指令。");
        }


        chat.settings.injectLatestThought = injectThoughtToggle.checked;
        if (validThoughtRounds) chat.settings.thoughtInjectionRounds = thoughtRounds;
        const onlineOnlyRestrictionValue = document.getElementById('online-only-restriction-select').value;
        chat.settings.enableOnlineOnlyRestriction = onlineOnlyRestrictionValue === 'null' ? null : onlineOnlyRestrictionValue === 'true';

        // 新增：保存AI行为控制设置
        const thoughtsValue = document.getElementById('chat-enable-thoughts-select').value;
        if (thoughtsValue === 'null') {
          chat.settings.enableThoughts = null;
        } else {
          chat.settings.enableThoughts = thoughtsValue === 'true';
        }

        const qzoneValue = document.getElementById('chat-enable-qzone-actions-select').value;
        if (qzoneValue === 'null') {
          chat.settings.enableQzoneActions = null;
        } else {
          chat.settings.enableQzoneActions = qzoneValue === 'true';
        }

        const viewMyPhoneValue = document.getElementById('chat-enable-view-myphone-select').value;
        if (viewMyPhoneValue === 'null') {
          chat.settings.enableViewMyPhone = null;
        } else {
          chat.settings.enableViewMyPhone = viewMyPhoneValue === 'true';
        }

        const crossChatValue = document.getElementById('chat-enable-cross-chat-select').value;
        if (crossChatValue === 'null') {
          chat.settings.enableCrossChat = null;
        } else {
          chat.settings.enableCrossChat = crossChatValue === 'true';
        }

        const promptClearMemoryValue = document.getElementById('chat-prompt-clear-memory-select').value;
        if (promptClearMemoryValue === 'null') {
          chat.settings.promptClearMemoryOnChatClear = null;
        } else {
          chat.settings.promptClearMemoryOnChatClear = promptClearMemoryValue === 'true';
        }

        chat.settings.enableMultiReply = replyCountEnabled;
        if (replyCountDraft.settings) Object.assign(chat.settings, replyCountDraft.settings);

        chat.settings.offlineMinLength = parseInt(document.getElementById('offline-min-length-input').value) || 100;
        chat.settings.offlineMaxLength = parseInt(document.getElementById('offline-max-length-input').value) || 300;
        chat.settings.offlinePresetId = document.getElementById('offline-preset-select').value || null;
        const offlineContinuousEl = document.getElementById('offline-continuous-layout-toggle');
        if (offlineContinuousEl) chat.settings.offlineContinuousLayout = offlineContinuousEl.checked;

        // 保存表情包识图设置
        chat.settings.enableStickerVision = document.getElementById('enable-sticker-vision-checkbox').checked;

        // 保存表情包智能匹配设置
        chat.settings.enableStickerSmartMatch = document.getElementById('enable-sticker-smart-match-checkbox').checked;

        const newOriginalName = document.getElementById('ai-original-name-input').value.trim();
        if (!newOriginalName) return alert('对方本名不能为空！');
        chat.originalName = newOriginalName;
        window.CharacterIdentity?.saveSettings(chat);
        window.CharacterTodos.saveSettings(chat);
        const persona = document.getElementById('ai-persona').value;
        if (window.CharacterNetwork) window.CharacterNetwork.setPersona(chat.settings, persona);
        else chat.settings.aiPersona = persona;
        
        // 保存动态年龄设置
        chat.settings.enableDynamicAge = document.getElementById('ai-dynamic-age-toggle').checked;
        const bYear = parseInt(document.getElementById('ai-birthday-year').value);
        const bMonth = parseInt(document.getElementById('ai-birthday-month').value);
        const bDay = parseInt(document.getElementById('ai-birthday-day').value);
        chat.settings.aiBirthday = {
            year: isNaN(bYear) ? null : bYear,
            month: isNaN(bMonth) ? null : bMonth,
            day: isNaN(bDay) ? null : bDay
        };
        
        window.ttsSettings.saveChat(chat);

        chat.settings.ttsLanguage = document.getElementById('ai-voice-lang-select').value;
        chat.settings.showSeconds = document.getElementById('chat-show-seconds-switch').checked;
        chat.settings.enableTts = document.getElementById('enable-tts-switch').checked;
        chat.settings.enableRealVoice = document.getElementById('enable-real-voice-switch').checked;
        chat.settings.realVoiceOperation = document.getElementById('real-voice-operation-select').value;
        chat.settings.voiceUnderstandingMode = document.getElementById('voice-understanding-mode-select').value;
        chat.settings.voiceTranscriptionUrl = document.getElementById('voice-transcription-url-input').value.trim();
        chat.settings.voiceTranscriptionModel = document.getElementById('voice-transcription-model-input').value.trim() || 'whisper-1';
        chat.settings.voiceTranscriptionKey = document.getElementById('voice-transcription-key-input').value.trim();
        chat.settings.voiceMaxDuration = parseInt(document.getElementById('voice-max-duration-select').value, 10) || 60;
        chat.settings.voiceConfirmTranscript = document.getElementById('voice-confirm-transcript-switch').checked;
        chat.settings.voiceCallInputMode = document.getElementById('voice-call-input-mode-select').value;
        chat.settings.voiceCallUnderstandingMode = document.getElementById('voice-call-understanding-select').value;
        chat.settings.voiceCallTextFallback = document.getElementById('voice-call-text-fallback-switch').checked;
        chat.settings.aiAvatar = document.getElementById('ai-avatar-preview').src;
        chat.settings.myRealName = document.getElementById('my-real-name-input').value.trim();
        chat.settings.myNickname = document.getElementById('my-nickname-input').value.trim() || '我';
        chat.settings.actionCooldownMinutes = parseInt(document.getElementById('ai-action-cooldown-input').value) || 10;

        const selectedGroupId = document.getElementById('assign-group-select').value;
        chat.groupId = selectedGroupId ? parseInt(selectedGroupId) : null;
      }

      // 保存视频通话优化设置
      if (typeof window.saveVideoOptimizationSettings === 'function') {
        window.saveVideoOptimizationSettings(chat);
      }
      if (!chat.isGroup && window.mcpManager && typeof window.mcpManager.readPermissionEditor === 'function') {
        chat.settings.mcp = window.mcpManager.readPermissionEditor(
          document.getElementById('chat-mcp-permission-editor')
        );
      }

      const previousNarratorSettings = {
        enableNarratorMode: chat.settings.enableNarratorMode,
        customNarratorPrompt: chat.settings.customNarratorPrompt,
        enableChatFiles: chat.settings.enableChatFiles
      };
      chat.settings.enableNarratorMode = narratorModeToggle.checked;
      chat.settings.customNarratorPrompt = narratorPromptDraft;
      chat.settings.enableChatFiles = document.getElementById('enable-chat-files-toggle').checked;
      try {
        if (window.CharacterNetworkSettings) await window.CharacterNetworkSettings.saveChat(chat);
        else await db.chats.put(chat);
      } catch (error) {
        Object.assign(chat.settings, previousNarratorSettings);
        if (!chat.isGroup) {
          chat.settings.myRealName = previousRealName;
          chat.settings.aiPersona = previousPersona;
          if (previousPersonaParagraphIds === undefined) delete chat.settings.personaParagraphIds;
          else chat.settings.personaParagraphIds = previousPersonaParagraphIds;
        }
        showToast(error.message || '聊天设置保存失败，请重试。', 'error');
        return;
      }
      window.ChatFiles?.sync(chat);
      if (remarkChangeMessage) appendMessage(remarkChangeMessage, chat);
      if (!chat.isGroup) {
        await syncCharacterNameInGroups(chat);
        await syncCharacterAvatarInGroups(chat);
      }
      applyLyricsBarPosition(chat);
      applyScopedCss(chat.settings.customCss, '#chat-messages', 'custom-bubble-style');
      const returningFromSettings = document.getElementById('chat-settings-screen').classList.contains('active');
      showScreen('chat-interface-screen');
      if (!returningFromSettings) renderChatInterface(state.activeChatId);
      renderChatList();
      if (shouldOpenPetSetup && window.CharacterBond) {
        window.CharacterBond.showBondModal('pet', chat);
      }
      if (window.voiceRecording?.refreshAvailability) window.voiceRecording.refreshAvailability();
    });
    // 暴露需要跨文件引用的函数到 window
    window.handleWorldBookImport = handleWorldBookImport;
    window.exportWorldBooks = exportWorldBooks;
    window.showAnnouncementActions = showAnnouncementActions;
    window.handlePinAnnouncement = handlePinAnnouncement;
    window.handleDeleteAnnouncement = handleDeleteAnnouncement;
    window.forceGlobalCleanup = forceGlobalCleanup;

};
