const qatch = require('await-to-js').default;
const { GraphQLUpload } = require('apollo-server');
const { forwardTo: forwardToPrisma } = require('prisma-binding');
const { RichRenderer } = require('lapki/build/lib/components/RichEditor/RichRenderer'); // eslint-disable-line import/no-extraneous-dependencies
const ReactDOMServer = require('react-dom/server');
const React = require('react');
const { StaticRouter, Route } = require('react-router-dom');
const striptags = require('striptags');
const sendgridClient = require('@sendgrid/client');
const _ = require('lodash');

const iCompassResolvers = require('./iCompass');
const { mutations: authMutations } = require('../auth/mutations');
const { queries: authQueries } = require('../auth/queries');
const { mutations: fileMutations, resolverWithFiles } = require('./files');
const { mutations: dbMutations } = require('./db');
const { queries: searchQueries } = require('./search');

const forwardToPrismaDb = forwardToPrisma('db');

// const REQUEST_DELAY = 1;
// const delayPromise = (promise, time) => Promise.all([
//   promise,
//   new Promise(resolve => setTimeout(resolve, time)),
// ]).then(([response]) => response);

function forward(...args) {
  return forwardToPrismaDb(...args);
  // return delayPromise(forwardToPrismaDb(...args), REQUEST_DELAY);
}

const createMenuItem = async (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  const [createItemError, newItem] = await qatch(ctx.db.mutation.createMenuItem(args, info));
  if(createItemError) { reject(createItemError); return; }

  const { data: { item: parentItemInput } } = args;

  if(!parentItemInput) {
    // No parent item, nothing else to do
    resolve(newItem);
    return;
  }

  // We are creating an item who has a parent item
  // so we need to add this item to the parent item items list
  const updateParentArgs = {
    where: { id: parentItemInput.connect.id },
    data: {
      items: { connect: [{ id: newItem.id }] },
    },
  };
  const [updateParentError] = await qatch(ctx.db.mutation.updateMenuItem(updateParentArgs, '{id}'));
  if(updateParentError) { reject(updateParentError); return; }

  resolve(newItem);
});

const updateMenuItem = async (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  const [exisitingItemError, existingItem] = await qatch(ctx.db.query.menuItem({ where: args.where }, '{id, item {id}}'));
  if(exisitingItemError) { reject(exisitingItemError); return; }

  const [updateItemError, newItem] = await qatch(ctx.db.mutation.updateMenuItem(args, info));
  if(updateItemError) { reject(updateItemError); return; }

  const { data: { item: parentItemInput } } = args;

  if(!parentItemInput) {
    // No parent item, nothing else to do
    resolve(newItem);
    return;
  }

  // Remove this item from old parent item items list
  if(existingItem && existingItem.item) {
    const updateOldParentArgs = {
      where: { id: existingItem.item.id },
      data: {
        items: { disconnect: [{ id: existingItem.id }] },
      },
    };
    const [updateOldParentError] = await qatch(ctx.db.mutation.updateMenuItem(updateOldParentArgs, '{id}'));
    if(updateOldParentError) { reject(updateOldParentError); return; }
  }

  // Add this item to the parent item items list
  const updateParentArgs = {
    where: { id: parentItemInput.connect.id },
    data: {
      items: { connect: [{ id: newItem.id }] },
    },
  };
  const [updateParentError] = await qatch(ctx.db.mutation.updateMenuItem(updateParentArgs, '{id}'));
  if(updateParentError) { reject(updateParentError); return; }


  resolve(newItem);
});
const renderPostBodyHtml = (bodyJson) => {
  let html = ReactDOMServer.renderToStaticMarkup(
    React.createElement(StaticRouter, { location: '/', context: {} },
      React.createElement(RichRenderer, { json: bodyJson })),
  );
  // Add spaces around tags so that when they're removed, the words don't mush
  html = html.replace(/</g, ' <');
  html = html.replace(/>/g, '> ');
  // Replace char codes with spaces to avoid mangling the words they're next too
  html = html.replace(/&[a-z0-9#]+;/gi, ' ');

  const plainText = striptags(html);
  return plainText;
};

const transformPostBodyHtmlArgs = (args) => {
  if(args.data.bodyJson) {
    args.data.bodyHtml = renderPostBodyHtml(args.data.bodyJson);
  }
  return args;
};

const updatePost = (parent, args, ctx, info) => {
  args = transformPostBodyHtmlArgs(args);
  return resolverWithFiles('updatePost', { oneFields: ['coverImage'], manyFields: ['files', 'images'] })(parent, args, ctx, info);
};

const createPost = (parent, args, ctx, info) => {
  args = transformPostBodyHtmlArgs(args);
  return resolverWithFiles('createPost', { oneFields: ['coverImage'], manyFields: ['files', 'images'], connectUser: true })(parent, args, ctx, info);
};

const subscribeToEmailList = async (parent, args, ctx, info) => new Promise(async (resolve, reject) => {
  sendgridClient.setApiKey(ctx.settings.sendgrid.apiKey);

  // Create the recipient
  const recipRequest = {
    body: [{ email: args.email }],
    method: 'POST',
    url: '/v3/contactdb/recipients',
  };
  const [recipError, recipResponse] = await qatch(sendgridClient.request(recipRequest));
  if(recipError) { reject(recipError); return; }

  const recipId = _.get(recipResponse, '[1].persisted_recipients[0]');
  if(!recipId) {
    reject(new Error('Could not save any recipients.'));
    return;
  }

  // Add recipient to lists
  const promises = args.lists.map(async (listId) => {
    const listRequest = {
      method: 'POST',
      url: `/v3/contactdb/lists/${listId}/recipients/${recipId}`,
    };
    return sendgridClient.request(listRequest);
  });
  Promise.all(promises).then((response) => {
    resolve({ ok: true });
    setTimeout(() => resolve({ ok: true }), 3000);
  })
    .catch((error) => {
      reject(error);
      console.log('Error adding recipient to list: ', error);
    });
});

const resolvers = {
  Upload: GraphQLUpload,
  Query: {
    ...authQueries,
    ...searchQueries,

    currentUser: async (root, args, ctx, info) => {
      let user = ctx.user;
      try {
        user = { ...user, ...await authQueries.currentUser(root, args, ctx, info) };
      } catch(error) {
        // ctx should already have the annon user loaded
      }

      return user;
    },

    post: forward,
    posts: forward,
    postsConnection: forward,

    user: forward,
    users: forward,
    usersConnection: forward,

    role: forward,
    roles: forward,
    rolesConnection: forward,
    permission: forward,
    permissions: forward,
    permissionsConnection: forward,

    menu: forward,
    menus: forward,
    menusConnection: forward,
    menuItem: forward,
    menuItems: forward,
    menuItemsConnection: forward,

    slider: forward,
    sliders: forward,
    slidersConnection: forward,
    sliderItem: forward,
    sliderItems: forward,
    sliderItemsConnection: forward,

    timelineItem: forward,
    timelineItems: forward,
    timelineItemsConnection: forward,

    ...iCompassResolvers,
  },
  Mutation: {
    ...authMutations,
    ...dbMutations,
    ...fileMutations,

    subscribeToEmailList,

    createRole: forward,
    updateRole: forward,
    deleteRole: forward,
    createPermission: forward,
    updatePermission: forward,
    deletePermission: forward,

    createMenu: forward,
    updateMenu: forward,
    deleteMenu: forward,
    createMenuItem,
    updateMenuItem,
    deleteMenuItem: forward,

    createTimelineItem: resolverWithFiles('createTimelineItem', { oneFields: ['photo'] }),
    updateTimelineItem: resolverWithFiles('updateTimelineItem', { oneFields: ['photo'] }),
    deleteTimelineItem: forward,

    createSlider: forward,
    updateSlider: forward,
    deleteSlider: forward,
    createSliderItem: forward,
    updateSliderItem: forward,
    deleteSliderItem: forward,

    createPost,
    updatePost,
    deletePost: forward,
  },
};

module.exports = { resolvers };
