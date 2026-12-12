import assert from 'node:assert/strict';
import { launchSession, pressKey, waitFor } from './support/helpers.mjs';
import { test } from 'node:test';

await test("目录图标复用与过期预览请求", async () => {
    /** 目录添加保留本地图标，失败徽标改名和关闭后的防抖不发起新请求。 */



    const {server,chrome,send,evalJS} = await launchSession();
    try {
        const external = [];
        await send('Fetch.enable', {patterns:[{urlPattern:'https://a.favicon.im/*'}, {urlPattern:'https://www.google.com/s2/favicons*'}]});
        send('Fetch.requestPaused', event => {
            external.push(event.request.url);
            send('Fetch.failRequest', {requestId:event.requestId,errorReason:'Failed'}).catch(()=>{});
        });
        const selected = await evalJS(`(async () => {
        await openEditModal();
        openBookmarkPicker();
        const item = dom.pickerContent.querySelector('.picker-item:not(:disabled)');
        const expected = pageData.categories.flatMap(cat=>cat.bookmarks).find(bm=>bm.url===item.dataset.url);
        item.dataset.name = 'DOM 中的伪造名称';
        item.click();
        const draft = modalState.draftBookmarks.at(-1);
        const image = dom.editList.lastElementChild.querySelector('img');
        const collected = collectEditData();
        saveUserBookmarks(collected);
        cancelEditModal();
        loadBookmarks();
        return {expected:{name:expected.name,icon:expected.icon,desc:expected.desc},
            draft:{name:draft.name,icon:draft.icon,desc:draft.desc},
            renderedIcon:image.getAttribute('src'), savedIcon:pageData.bookmarks.at(-1).icon};
    })()`);
        assert.deepEqual(selected.draft,selected.expected);
        assert.equal(selected.renderedIcon,await evalJS(`window.__imageAssetUrl(${JSON.stringify(selected.expected.icon)})`));
        assert.equal(selected.savedIcon,selected.expected.icon);
        assert.equal(external.length,0);
        console.log('✅ 从目录添加、草稿预览与保存均使用原始本地图标和元数据，无外部图标请求');

        const equivalentUrl = await evalJS(`(async () => {
        await openEditModal();
        const row = dom.editList.querySelector('.edit-row-card');
        const field = row.querySelector('.edit-url');
        const originalIcon = row.querySelector('img').getAttribute('src');
        field.value = ' ' + field.value + ' ';
        field.dispatchEvent(new Event('input', { bubbles: true }));
        await new Promise(resolve => setTimeout(resolve, CONFIG.SUGGEST.DEBOUNCE_MS + 30));
        const previewIcon = row.querySelector('img')?.getAttribute('src');
        await saveEditModal();
        return { originalIcon, previewIcon, savedIcon: pageData.bookmarks[0].icon };
    })()`);
        assert.ok(equivalentUrl.originalIcon.startsWith('./image-builds/'));
        assert.equal(equivalentUrl.previewIcon, equivalentUrl.originalIcon);
        assert.ok(equivalentUrl.savedIcon.startsWith('./icons/'));
        assert.equal(await evalJS(`window.__imageAssetUrl(pageData.bookmarks[0].icon)`), equivalentUrl.originalIcon);
        assert.equal(external.length, 0);

        await evalJS(`(async () => {
        await openEditModal();
        replaceBookmarkDraft([{name:'旧名称',url:'https://performance-icon.invalid/',icon:'data:image/png;base64,broken'}]); renderEditList();
    })()`);
        await waitFor(evalJS, '!!dom.editList.querySelector(".edit-favicon-initial")');
        const before = external.length;
        assert.equal(await evalJS(`(() => {
        const row=dom.editList.querySelector('.edit-row-card');
        const badge=row.querySelector('.edit-favicon-initial');
        const input=row.querySelector('.edit-name');
        for (const value of ['新名称','最新名称']) {
            input.value=value; input.dispatchEvent(new Event('input',{bubbles:true}));
        }
        return badge===row.querySelector('.edit-favicon-initial') && badge.textContent==='最' &&
            !row.querySelector('img') && modalState.draftBookmarks[0].name==='最新名称' &&
            row.querySelector('.drag-handle').getAttribute('aria-label').includes('最新名称');
    })()`),true);
        assert.equal(external.length,before);
        console.log('✅ 图标失败后的改名只更新现有首字徽标，不重建图片或重试外部请求');

        assert.equal(await evalJS(`(async () => {
        const row=dom.editList.querySelector('.edit-row-card');
        const box=row.querySelector('.edit-favicon-box');
        const badge=box.firstElementChild;
        const url=row.querySelector('.edit-url');
        url.value='https://cancelled-icon.invalid/';
        url.dispatchEvent(new Event('input',{bubbles:true}));
        cancelEditModal();
        await new Promise(resolve=>setTimeout(resolve,CONFIG.SUGGEST.DEBOUNCE_MS+30));
        return box.firstElementChild===badge && !box.querySelector('img');
    })()`),true);
        assert.equal(external.length,before);
        console.log('✅ 关闭设置后未执行的图标预览不会继续创建图片和联网请求');

        await evalJS(`(async () => {
        await openEditModal();
        while (dom.editList.querySelectorAll('.edit-row-card').length > 2) dom.editList.lastElementChild.querySelector('.del-btn').click();
        const rows = [...dom.editList.querySelectorAll('.edit-row-card')];
        rows.forEach((row,i) => {
            const input = row.querySelector('.edit-url');
            input.value = 'https://row-' + i + '.example/';
            input.dispatchEvent(new Event('input',{bubbles:true}));
        });
    })()`);
        await waitFor(async () => external.some(url=>url.includes('row-0.example')) && external.some(url=>url.includes('row-1.example')), 'true');
        assert.deepEqual(await evalJS('[...dom.editList.querySelectorAll(".edit-url")].map(el => el.value)'), ['https://row-0.example/','https://row-1.example/']);
        await evalJS('cancelEditModal()');
        console.log('✅ 两行快速修改 URL 均独立更新图标预览，草稿地址正确');
    } finally {
        await chrome.close();
        await server.close();
    }
});

await test("挑选器节点复用与目录失效", async () => {
    /** 重复打开目录复用节点，草稿成员变化只更新可用性，目录内容变化可靠失效。 */



    const {server,chrome,send,evalJS} = await launchSession();
    try {
        await send('Emulation.setEmulatedMedia',{features:[{name:'prefers-reduced-motion',value:'reduce'}]});
        await evalJS('openEditModal()');
        await waitFor(evalJS,'document.getElementById("editModal").open');
        assert.equal(await evalJS(`(async () => {
        openBookmarkPicker();
        window.reuseItems=[...dom.pickerContent.querySelectorAll('.picker-item')];
        let replaced=0;
        const observer=new MutationObserver(records=>{replaced+=records.length;});
        observer.observe(dom.pickerContent,{childList:true,subtree:true});
        dom.donePickerBtn.click();openBookmarkPicker();
        await new Promise(requestAnimationFrame);
        observer.disconnect();
        return reuseItems.length>0 && reuseItems.every(node=>node.isConnected) && replaced===0;
    })()`),true);
        console.log('✅ 相同目录重复打开时全部复用卡片和图片，零内容节点替换');

        assert.equal(await evalJS(`(() => {
        window.reusePick=reuseItems.find(item=>!item.disabled);
        window.reuseImage=reusePick.querySelector('img');
        const before=dom.editList.querySelectorAll('.edit-row-card').length;
        const unaffected=reuseItems.find(item=>!item.disabled && item.dataset.url!==reusePick.dataset.url);
        const NativeURL=window.URL;
        let unrelatedParses=0;
        window.URL=new Proxy(NativeURL,{construct(target,args,newTarget) {
            if (args[0]===unaffected.dataset.url) unrelatedParses++;
            return Reflect.construct(target,args,newTarget);
        }});
        try { reusePick.click(); } finally { window.URL=NativeURL; }
        const added=reusePick.disabled && dom.editList.querySelectorAll('.edit-row-card').length===before+1;
        dom.donePickerBtn.click();openBookmarkPicker();
        return unrelatedParses===0 && added && reusePick.isConnected && reusePick.querySelector('img')===reuseImage && reusePick.disabled;
    })()`),true);
        assert.equal(await evalJS(`(() => {
        dom.donePickerBtn.click();
        dom.editList.querySelector('.edit-row-card:last-child .del-btn').click();
        openBookmarkPicker();
        return !reusePick.disabled && reusePick.isConnected && reusePick.querySelector('img')===reuseImage &&
            reusePick.getAttribute('aria-label').startsWith('添加快捷书签：');
    })()`),true);
        assert.equal(await evalJS(`(async () => {
        reusePick.click();dom.donePickerBtn.click();cancelEditModal();
        await openEditModal();openBookmarkPicker();
        return reusePick.isConnected && !reusePick.disabled && reusePick.querySelector('img')===reuseImage;
    })()`),true);
        console.log('✅ 添加、删除和取消草稿后同步禁用状态，保留现有图标节点');

        assert.equal(await evalJS(`(() => {
        dom.donePickerBtn.click();
        const [category, ...categories] = pageData.categories;
        const [old, ...bookmarks] = category.bookmarks;
        const bookmark = { ...old, icon: old.icon==='./icons/github.com.png'?'./icons/bilibili.com.png':'./icons/github.com.png' };
        pageData.categories = [{ ...category, bookmarks: [bookmark, ...bookmarks] }, ...categories];
        openBookmarkPicker();
        const updated=[...dom.pickerContent.querySelectorAll('.picker-item')].find(item=>item.dataset.url===bookmark.url);
        return reuseItems.every(node=>!node.isConnected) && updated.querySelector('img').getAttribute('src')===window.__imageAssetUrl(bookmark.icon);
    })()`),true);
        assert.equal(await evalJS(`(() => {
        dom.donePickerBtn.click();
        const before=dom.pickerContent.firstElementChild;
        const [category, ...categories] = pageData.categories;
        pageData.categories = [{ ...category, icon: './icons/dev.svg' }, ...categories];
        openBookmarkPicker();
        return dom.pickerContent.firstElementChild!==before &&
            dom.pickerContent.firstElementChild.querySelector('img').getAttribute('src')==='./icons/dev.svg';
    })()`),true);
        console.log('✅ 书签或分类图标单独变化时重建目录，缓存不会遮蔽新内容');
    } finally {
        await chrome.close();
        await server.close();
    }
});

await test('关闭目录后滚到最后新增书签并归还焦点', async () => {
    const {server,chrome,send,evalJS} = await launchSession();
    try {
        await send('Emulation.setDeviceMetricsOverride', {width:390,height:700,deviceScaleFactor:1,mobile:false});
        await evalJS('dom.editBookmarksBtn.click()');
        await waitFor(evalJS, "dom.editModal.open");
        const openPicker = async () => {
            await evalJS('dom.editList.scrollTop = 0; dom.togglePickerBtn.focus(); dom.togglePickerBtn.click()');
            await waitFor(evalJS, "document.getElementById('bookmarkPicker').open");
        };
        const waitForReturn = () => waitFor(evalJS, `!document.getElementById('bookmarkPicker').open
          && document.activeElement === dom.togglePickerBtn && OverlayStack.top()?.id === 'editModal'`);
        await openPicker();
        await evalJS(`dom.pickerContent.querySelector('.picker-item:not(:disabled)').click();
          dom.pickerContent.querySelector('.picker-item:not(:disabled)').click()`);
        assert.equal(await evalJS('dom.editList.scrollTop'), 0);
        await evalJS('dom.donePickerBtn.click()');
        await waitForReturn();
        await waitFor(evalJS, `(() => {
            const list = dom.editList, row = list.lastElementChild;
            const viewport = list.getBoundingClientRect(), bounds = row.getBoundingClientRect();
            return list.scrollTop > 0 && bounds.top >= viewport.top - 1 && bounds.bottom <= viewport.bottom + 1;
        })()`);

        await openPicker();
        await pressKey(evalJS, 'Escape');
        await waitForReturn();
        assert.equal(await evalJS('dom.editList.scrollTop'), 0, '没有新增书签时保留列表滚动位置');
    } finally {
        await chrome.close();
        await server.close();
    }
});

test("导入、导出与保存保留首条有效书签及其简介语义", async () => {
    const a = { name: 'Zulu', url: 'https://www.example.com/', icon: './icons/github.com.png', desc: '目录简介' };
    const { server, chrome, evalJS } = await launchSession();
    try {
        await evalJS(`pageData.categories=[{name:'测试', bookmarks:[${JSON.stringify(a)}]}]`);
        for (const desc of [undefined, '']) {
            const item = { ...a };
            if (desc === undefined) delete item.desc; else item.desc = desc;
            const direct = await evalJS(`(async () => {
                storageRemove(CONFIG.KEYS.BOOKMARKS);
                saveUserBookmarks([${JSON.stringify(item)}]);
                loadBookmarks();
                return pageData.bookmarks[0].desc;
            })()`);
            assert.equal(direct, desc === undefined ? '目录简介' : '');
            const duplicate = { ...a, url: ' https://WWW.EXAMPLE.COM:443 ', name: '后续同址书签', desc: '重复简介' };
            const malformed = { name: '无效网址', url: { toString: null } };
            const malformedName = { ...duplicate, name: { toString: null } };
            await evalJS(`(async () => {
                await openEditModal();
                const transfer = new DataTransfer();
                const records = ${JSON.stringify([malformed, item, malformedName, duplicate])};
                const input = ${desc === undefined}
                    ? { categories: [{bookmarks: [...Array(150000).fill(null), ...records]}] } : records;
                transfer.items.add(new File([JSON.stringify(input)], 'bookmarks.json', { type: 'application/json' }));
                dom.importJsonInput.files = transfer.files;
                dom.importJsonInput.dispatchEvent(new Event('change', { bubbles: true }));
            })()`);
            await waitFor(evalJS, 'OverlayStack.top()?.id === "confirmModal"');
            assert.match(await evalJS('dom.confirmTitle.textContent'), /导入草稿确认/);
            const imported = await evalJS(`(async () => {
                dom.confirmOkBtn.click();
                const importedNames = modalState.draftBookmarks.map(bookmark => bookmark.name);
                dom.addBookmarkBtn.click();
                const row = dom.editList.lastElementChild;
                for (const [selector, value] of [['.edit-name', '手动重复'], ['.edit-url', ${JSON.stringify(duplicate.url)}]]) {
                    const input = row.querySelector(selector);
                    input.value = value;
                    input.dispatchEvent(new Event('input', { bubbles: true }));
                }
                document.getElementById('tab-btn-data').click();
                const create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click; let blob;
                URL.createObjectURL = value => { blob = value; return create(value); };
                HTMLAnchorElement.prototype.click = function() {};
                let exported;
                try { dom.exportJsonBtn.click(); exported = JSON.parse(await blob.text()).bookmarks; }
                finally { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click; }
                dom.saveEditBtn.click();
                return { importedNames, exported };
            })()`);
            const { url, ...override } = item;
            const withOrigin = { ...item, desc: desc ?? '目录简介', overrides: override };
            assert.deepEqual(imported, { importedNames: [a.name], exported: [withOrigin] });
            await waitFor(evalJS, '!dom.editModal.open');
            const saved = await evalJS(`(() => {
                loadBookmarks();
                const { keys, meta } = storageGet(CONFIG.KEYS.BOOKMARKS);
                return { keys, meta, bookmarks: pageData.bookmarks };
            })()`);
            assert.deepEqual(saved, {
                keys: [url],
                meta: { [url]: override },
                bookmarks: [withOrigin]
            });
        }
        const backup = await evalJS(`(async () => {
            await openEditModal();
            replaceBookmarkDraft(getDerivedBookmarks([ ${JSON.stringify(a.url)} ], pageData.categories));
            const backup = collectEditData();
            importBookmarksJSON(new File([JSON.stringify({version:'1.1', bookmarks:backup})], 'backup.json'));
            return backup;
        })()`);
        assert.deepEqual(backup[0].overrides, {});
        await waitFor(evalJS, 'OverlayStack.top()?.id === "confirmModal"');
        await evalJS('dom.confirmOkBtn.click(); saveEditModal()');
        assert.deepEqual(await evalJS(`(() => {
            const stored = storageGet(CONFIG.KEYS.BOOKMARKS);
            const [category, ...categories] = pageData.categories;
            const [bookmark, ...bookmarks] = category.bookmarks;
            pageData.categories = [{ ...category, bookmarks: [{ ...bookmark, name: '目录更新' }, ...bookmarks] }, ...categories];
            loadBookmarks();
            return { meta: stored.meta, name: pageData.bookmarks[0].name };
        })()`), { meta: {}, name: '目录更新' });
        await evalJS(`(async () => {
            await openEditModal();
            importBookmarksJSON(new File([JSON.stringify([{name:'自定义名称',url:${JSON.stringify(a.url)}}])], 'legacy.json'));
        })()`);
        await waitFor(evalJS, 'OverlayStack.top()?.id === "confirmModal"');
        await evalJS('dom.confirmOkBtn.click(); saveEditModal()');
        assert.deepEqual(await evalJS(`(() => {
            const bookmark = pageData.bookmarks[0];
            return [bookmark.icon, pageData.categories[0].bookmarks[0].icon,
                storageGet(CONFIG.KEYS.BOOKMARKS).meta[bookmark.url]];
        })()`), [a.icon, a.icon, {name:'自定义名称'}]);
        assert.deepEqual(await evalJS(`(() => {
            const first = 'https://example.test', alias = 'https://EXAMPLE.TEST:443/';
            storageSet(CONFIG.KEYS.BOOKMARKS, {version:1, keys:[first, alias],
                meta:{[first]:{name:'旧记录首条'}, [alias]:{name:'旧记录次条'}}});
            loadBookmarks();
            return pageData.bookmarks.map(({name,url}) => ({name,url}));
        })()`), [{name:'旧记录首条',url:'https://example.test'}]);
    } finally {
        await chrome.close();
        await server.close();
    }
});

test('导入数字名称后保存并重载，目录书签也保留原名', async () => {
    const { server, chrome, evalJS } = await launchSession();
    try {
        await evalJS(`(async () => {
            await openEditModal();
            const records = [0, 123].map((name, i) => ({ name, url: pageData.bookmarks[i].url }));
            importBookmarksJSON(new File([JSON.stringify(records)], 'numbers.json'));
        })()`);
        await waitFor(evalJS, 'OverlayStack.top()?.id === "confirmModal"');
        await evalJS('dom.confirmOkBtn.click(); saveEditModal()');
        assert.deepEqual(await evalJS('loadBookmarks(); pageData.bookmarks.map(bm => bm.name)'), ['0', '123']);
    } finally {
        await chrome.close();
        await server.close();
    }
});

test('导出前拦截无效的已有书签并返回编辑页', async () => {
    const { server, chrome, evalJS } = await launchSession();
    try {
        const result = await evalJS(`(async () => {
            await openEditModal();
            const input = dom.editList.querySelector('.edit-url');
            input.value = 'https://';
            input.dispatchEvent(new Event('input', { bubbles: true }));
            document.getElementById('tab-btn-data').click();
            const create = URL.createObjectURL;
            let created = 0;
            URL.createObjectURL = blob => { created++; return create(blob); };
            try { dom.exportJsonBtn.click(); }
            finally { URL.createObjectURL = create; }
            return { created, editing: !dom.tabBookmarks.hidden, message: dom.confirmMsg.textContent };
        })()`);
        assert.equal(result.created, 0);
        assert.equal(result.editing, true);
        assert.match(result.message, /有效的 URL/);
        const emptyBackup = await evalJS(`(async () => {
            dom.confirmOkBtn.click();
            while (dom.editList.querySelector('.del-btn')) dom.editList.querySelector('.del-btn').click();
            document.getElementById('tab-btn-data').click();
            const create = URL.createObjectURL, click = HTMLAnchorElement.prototype.click;
            let blob;
            URL.createObjectURL = value => { blob = value; return create(value); };
            HTMLAnchorElement.prototype.click = () => {};
            try { dom.exportJsonBtn.click(); return JSON.parse(await blob.text()).bookmarks; }
            finally { URL.createObjectURL = create; HTMLAnchorElement.prototype.click = click; }
        })()`);
        assert.deepEqual(emptyBackup, []);
    } finally {
        await chrome.close();
        await server.close();
    }
});
