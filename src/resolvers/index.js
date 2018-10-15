const qatch = require('await-to-js').default;
const { GraphQLUpload } = require('apollo-server');
const { forwardTo: forwardToPrisma } = require('prisma-binding');
// const _ = require('lodash');

const iCompassResolvers = require('./iCompass');
const { mutations: authMutations } = require('../auth/mutations');
const { queries: authQueries } = require('../auth/queries');
const { mutations: fileMutations, resolverWithFiles } = require('./files');
const { mutations: dbMutations } = require('./db');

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

const resolvers = {
  Upload: GraphQLUpload,
  Query: {
    ...authQueries,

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
    updateMenuItem: forward,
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

    createPost: resolverWithFiles('createPost', { oneFields: ['coverImage'], manyFields: ['files', 'images'], connectUser: true }),
    updatePost: resolverWithFiles('updatePost', { oneFields: ['coverImage'], manyFields: ['files', 'images'] }),
    deletePost: forward,
  },
};

module.exports = { resolvers };
