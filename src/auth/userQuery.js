const query = `
  query User($where: UserWhereUniqueInput!){
    user(where: $where) {
      id
      name
      email
      lastLogin
      joinedAt
      roles {
        id
        name
        title
        description
        permissions
        roles {
          id
          name
          title
          description
          permissions
          roles {
            id
            name
            title
            description
            permissions
            roles {
              id
              name
              title
              description
              permissions
              roles {
                id
                name
                title
                description
                permissions
              }
            }
          }
        }
      }
    }
  }
`;

module.exports = { userQuery: query };
